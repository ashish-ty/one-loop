import { admit, fitsGrilling, type AdmissionCapacity, type QueueItem } from "@one-loop/domain";
import { and, eq, isNull, schema, sql, type Db } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { allocatableCapacity } from "../instance/capacity.js";
import { getSettings } from "../instance/settings.js";
import { QUEUES } from "../jobs.js";
import { appendRunEvent, type Tx } from "./events.js";

const QUEUE_LOCK = 4_211_338;

export interface TickResult {
  runs: string[];
  builds: string[];
}

export type AdmittedHandler = (runId: string) => Promise<void> | void;

/** Reasons admission is stopped for everyone (pause-all, host disk low), set by their slices. */
export type StopCheck = () => Promise<string | null>;

/**
 * The Run queue: reservations of CPU and memory against allocatable capacity, FIFO
 * with backfill, and Snapshot builds one at a time behind Runs. A reservation commits
 * in the same transaction as the Run's move to Starting.
 */
export class RunQueue {
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private ticking: Promise<TickResult> | null = null;
  private readonly onAdmitted: AdmittedHandler[] = [];
  stopChecks: StopCheck[] = [];

  constructor(private readonly deps: AppDeps) {}

  onRunAdmitted(h: AdmittedHandler): void {
    this.onAdmitted.push(h);
  }

  async capacity(): Promise<AdmissionCapacity & { stopReason: string | null }> {
    const s = await getSettings(this.deps.db);
    const alloc = await allocatableCapacity(this.deps);
    let stopReason: string | null = null;
    for (const check of this.stopChecks) stopReason ??= await check();
    return { cpus: alloc.cpus, memoryMb: alloc.memoryMb, maxConcurrentRuns: s.maxConcurrentRuns, backfillWaitMs: s.backfillWaitMinutes * 60_000, stopped: stopReason !== null, stopReason };
  }

  async usage(pool: "runs" | "grilling" = "runs") {
    if (pool === "runs") return this.usageIn(this.deps.db);
    const [row] = await this.deps.db
      .select({
        cpus: sql<number>`coalesce(sum(${schema.reservations.cpus}), 0)::float`,
        memoryMb: sql<number>`coalesce(sum(${schema.reservations.memoryMb}), 0)::int`,
        runs: sql<number>`count(*) filter (where ${schema.reservations.ownerKind} = 'run')::int`,
        builds: sql<number>`count(*) filter (where ${schema.reservations.ownerKind} = 'build')::int`,
      })
      .from(schema.reservations)
      .where(and(eq(schema.reservations.pool, pool), isNull(schema.reservations.releasedAt)));
    return { cpus: row?.cpus ?? 0, memoryMb: row?.memoryMb ?? 0, runs: row?.runs ?? 0, buildRunning: (row?.builds ?? 0) > 0 };
  }

  /** One admission pass. Safe to call from anywhere; passes never overlap. */
  tick(now = new Date()): Promise<TickResult> {
    this.ticking ??= this.doTick(now).finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async doTick(now: Date): Promise<TickResult> {
    const cap = await this.capacity();
    const { db } = this.deps;
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${QUEUE_LOCK})`);
      const queuedRuns = await tx.select().from(schema.runs).where(eq(schema.runs.state, "queued"));
      const builds = await tx
        .select({ id: schema.snapshots.id, createdAt: schema.snapshots.createdAt, cpus: schema.workspaces.cpus, memoryMb: schema.workspaces.memoryMb })
        .from(schema.snapshots)
        .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.snapshots.workspaceId))
        .where(and(eq(schema.snapshots.state, "building"), isNull(schema.snapshots.admittedAt)));
      const items: QueueItem[] = [
        ...queuedRuns.map((r) => ({ id: r.id, kind: "run" as const, cpus: r.reservedCpus, memoryMb: r.reservedMemoryMb, queuedAt: r.queuedAt })),
        ...builds.map((b) => ({ id: b.id, kind: "build" as const, cpus: b.cpus, memoryMb: b.memoryMb, queuedAt: b.createdAt })),
      ];
      const used = await this.usageIn(tx);
      const chosen = new Set(admit(items, used, cap, now));
      const out: TickResult = { runs: [], builds: [] };
      for (const r of queuedRuns) {
        if (!chosen.has(r.id)) {
          const wait = cap.stopReason;
          if (wait !== r.waitReason) await tx.update(schema.runs).set({ waitReason: wait }).where(eq(schema.runs.id, r.id));
          continue;
        }
        await tx.insert(schema.reservations).values({ ownerKind: "run", ownerId: r.id, pool: "runs", cpus: r.reservedCpus, memoryMb: r.reservedMemoryMb });
        await tx.update(schema.runs).set({ state: "starting", reason: null, waitReason: null }).where(eq(schema.runs.id, r.id));
        await appendRunEvent(tx, r.id, "state", { state: "starting", reason: null, reservation: { cpus: r.reservedCpus, memoryMb: r.reservedMemoryMb } });
        out.runs.push(r.id);
      }
      for (const b of builds) {
        if (!chosen.has(b.id)) continue;
        await tx.insert(schema.reservations).values({ ownerKind: "build", ownerId: b.id, pool: "runs", cpus: b.cpus, memoryMb: b.memoryMb });
        await tx.update(schema.snapshots).set({ admittedAt: now }).where(eq(schema.snapshots.id, b.id));
        out.builds.push(b.id);
      }
      return out;
    });
    for (const id of result.builds) await this.deps.jobs.send(QUEUES.snapshotBuild, { snapshotId: id });
    for (const id of result.runs) for (const h of this.onAdmitted) await Promise.resolve(h(id)).catch((e: unknown) => console.error("admitted handler failed", e));
    return result;
  }

  private async usageIn(tx: Tx | Db) {
    const [row] = await tx
      .select({
        cpus: sql<number>`coalesce(sum(${schema.reservations.cpus}), 0)::float`,
        memoryMb: sql<number>`coalesce(sum(${schema.reservations.memoryMb}), 0)::int`,
        runs: sql<number>`count(*) filter (where ${schema.reservations.ownerKind} = 'run')::int`,
        builds: sql<number>`count(*) filter (where ${schema.reservations.ownerKind} = 'build')::int`,
      })
      .from(schema.reservations)
      .where(and(eq(schema.reservations.pool, "runs"), isNull(schema.reservations.releasedAt)));
    return { cpus: row?.cpus ?? 0, memoryMb: row?.memoryMb ?? 0, runs: row?.runs ?? 0, buildRunning: (row?.builds ?? 0) > 0 };
  }

  /** Releases whatever an owner holds. Pass a transaction to release with a state change. */
  async release(ownerKind: "run" | "build" | "grilling", ownerId: string, tx?: Tx): Promise<void> {
    await (tx ?? this.deps.db)
      .update(schema.reservations)
      .set({ releasedAt: new Date() })
      .where(and(eq(schema.reservations.ownerKind, ownerKind), eq(schema.reservations.ownerId, ownerId), isNull(schema.reservations.releasedAt)));
    this.kick();
  }

  /** Grilling draws from its own slice and never queues behind Runs: it fits now or is refused. */
  async reserveGrilling(conversationId: string, want: { cpus: number; memoryMb: number }): Promise<boolean> {
    const s = await getSettings(this.deps.db);
    return this.deps.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${QUEUE_LOCK + 1})`);
      const [existing] = await tx.select().from(schema.reservations).where(and(eq(schema.reservations.ownerKind, "grilling"), eq(schema.reservations.ownerId, conversationId), isNull(schema.reservations.releasedAt)));
      if (existing) return true;
      const [row] = await tx
        .select({ cpus: sql<number>`coalesce(sum(${schema.reservations.cpus}), 0)::float`, memoryMb: sql<number>`coalesce(sum(${schema.reservations.memoryMb}), 0)::int` })
        .from(schema.reservations)
        .where(and(eq(schema.reservations.pool, "grilling"), isNull(schema.reservations.releasedAt)));
      if (!fitsGrilling(want, { cpus: row?.cpus ?? 0, memoryMb: row?.memoryMb ?? 0 }, { cpus: s.grillingCpus, memoryMb: s.grillingMemoryMb })) return false;
      await tx.insert(schema.reservations).values({ ownerKind: "grilling", ownerId: conversationId, pool: "grilling", cpus: want.cpus, memoryMb: want.memoryMb });
      return true;
    });
  }

  /** Runs a tick soon, e.g. after a release or a new Run. */
  kick(): void {
    if (this.closed) return;
    setImmediate(() => void this.tick().catch((e: unknown) => console.error("queue tick failed", e)));
  }

  start(intervalMs = 2000): void {
    this.timer ??= setInterval(() => void this.tick().catch((e: unknown) => console.error("queue tick failed", e)), intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** No more ticks of any kind; for shutdown. */
  close(): void {
    this.stop();
    this.closed = true;
  }

  /** Queue depth and how long the head has waited, for the status page. */
  async depth(now = new Date()): Promise<{ queued: number; headWaitMs: number | null }> {
    const rows = await this.deps.db.select({ queuedAt: schema.runs.queuedAt }).from(schema.runs).where(eq(schema.runs.state, "queued")).orderBy(schema.runs.queuedAt);
    return { queued: rows.length, headWaitMs: rows[0] ? now.getTime() - rows[0].queuedAt.getTime() : null };
  }
}
