import { and, eq, schema, sql } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { QUEUES } from "../jobs.js";
import { runOwner } from "../runs/container.js";
import type { PassRow, RunCtx, RunEngine, SideTurn } from "../runs/engine.js";
import { getSettings, updateSettings } from "./settings.js";

export const DISK_LOW = "host disk low";
export type DiskLevel = "ok" | "low" | "stop";

const REDO_TEXT = "The host ran low on disk and your last turn was cut short. Carry on with the step where you left off.";

export const diskLevel = (usedPct: number | null, low: number, stop: number): DiskLevel => (usedPct === null ? "ok" : usedPct >= stop ? "stop" : usedPct >= low ? "low" : "ok");

/**
 * Host disk watermarks (operations: host disk). At the low mark admission and Snapshot
 * builds stop and ended-Run volumes and unused Snapshots are pruned early; at the stop mark
 * running Runs go back to the Run queue, volumes kept, with no Inbox item, and resume on their own.
 */
export function registerDiskWatch(deps: AppDeps, engine: RunEngine) {
  const { db } = deps;

  async function level(): Promise<DiskLevel> {
    const s = await getSettings(db);
    return diskLevel(s.diskUsedPct, s.diskLowPct, s.diskStopPct);
  }

  deps.queue.stopChecks.push(async () => ((await level()) === "ok" ? null : DISK_LOW));

  /** A stopped Run waits in the queue, its turn redone when it's admitted again. */
  async function requeue(ctx: RunCtx, pass: PassRow, text: string, side?: SideTurn): Promise<void> {
    const resume = side ? { kind: "evaluate" as const, passId: pass.id } : { kind: "continue" as const, passId: pass.id, text };
    await engine.pause(ctx.run, "disk", null, resume);
    await db.transaction((tx) => engine.requeue(tx, ctx.run.id, null, { reason: DISK_LOW }));
    await db.update(schema.runs).set({ waitReason: DISK_LOW }).where(eq(schema.runs.id, ctx.run.id));
  }

  // Between turns: a Run due to start a turn while the disk is full goes back to the queue instead.
  engine.beforeTurnListeners.push(async (ctx: RunCtx, pass: PassRow, prompt: string, sessionId: string | null, side?: SideTurn) => {
    if ((await level()) !== "stop") return "continue";
    if (sessionId && !pass.sessionId) await db.update(schema.passes).set({ sessionId }).where(eq(schema.passes.id, pass.id));
    await requeue(ctx, pass, prompt, side);
    return "handled";
  });

  // Mid-turn: the turn was cancelled for the disk; redo it once there's room.
  engine.turnEndListeners.unshift(async (ctx: RunCtx, pass: PassRow) => {
    const pending = ctx.run.pendingStop as { kind?: string } | null;
    if (pending?.kind !== "disk") return "continue";
    await db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, ctx.run.id));
    await requeue({ ...ctx, run: { ...ctx.run, pendingStop: null } }, pass, REDO_TEXT);
    return "handled";
  });

  /** Cancels running turns; each Run goes back to the queue when its turn ends. */
  async function stopRunning(): Promise<number> {
    const claimed = await db
      .update(schema.runs)
      .set({ pendingStop: { kind: "disk" } })
      .where(and(eq(schema.runs.state, "running"), sql`${schema.runs.pendingStop} is null`))
      .returning({ id: schema.runs.id });
    for (const { id } of claimed) {
      await engine.log(id, "disk_full", {});
      const res = (await deps.gateway.control(runOwner(id), { op: "cancel", reason: "the host ran low on disk" }).catch(() => ({ cancelled: false }))) as { cancelled: boolean };
      // No turn was running: the next one goes back to the queue before it starts.
      if (!res.cancelled) await db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, id));
    }
    return claimed.length;
  }

  /** Ahead of retention: every ended Run's volumes, oldest first, and Snapshots nothing needs. */
  async function pruneEarly(now: Date): Promise<void> {
    await engine.pruneVolumes(now, 0);
    const workspaces = await db.select({ id: schema.workspaces.id }).from(schema.workspaces);
    for (const w of workspaces) await deps.snapshots.prune(w.id).catch((e: unknown) => console.error(`snapshot prune for ${w.id} failed`, e));
  }

  /** Reads the disk and acts on the watermarks. */
  async function check(now = new Date()): Promise<DiskLevel> {
    const reading = await deps.launcher.disk(false);
    await updateSettings(db, { diskUsedPct: reading.usedPct, diskCheckedAt: now });
    const l = await level();
    if (l !== "ok") await pruneEarly(now);
    if (l === "stop") await stopRunning();
    if (l === "ok") deps.queue.kick();
    return l;
  }

  engine.workers.push(async () => {
    await deps.jobs.work(QUEUES.diskWatch, () => check().then(() => undefined));
    await deps.jobs.schedule(QUEUES.diskWatch, "* * * * *");
  });

  return { check, level, stopRunning };
}

export type DiskWatch = ReturnType<typeof registerDiskWatch>;
