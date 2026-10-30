import { and, asc, desc, eq, gt, isNull, schema, sql } from "@one-loop/db";
import type { Preflight } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { allocatableCapacity } from "./capacity.js";
import { diskLevel } from "./disk.js";
import { getSettings } from "./settings.js";

export interface Alert {
  kind: string;
  text: string;
}

const PREFLIGHT_TTL_MS = 10 * 60_000;
/** A nightly backup is stale once it's this old. */
export const BACKUP_STALE_MS = 36 * 3_600_000;
const DAY = 86_400_000;

let cached: { at: number; value: Preflight | null } | null = null;

/** The launcher's preflight, cached: the banner asks on every page load. */
async function preflight(deps: AppDeps): Promise<Preflight | null> {
  if (cached && Date.now() - cached.at < PREFLIGHT_TTL_MS) return cached.value;
  const value = await deps.launcher.preflight().catch(() => null);
  cached = { at: Date.now(), value };
  return value;
}

async function lastBackupAt(deps: AppDeps): Promise<Date | null> {
  const [b] = await deps.db.select({ at: schema.backups.finishedAt }).from(schema.backups).where(eq(schema.backups.state, "done")).orderBy(desc(schema.backups.finishedAt)).limit(1);
  return b?.at ?? null;
}

/** Open alerts for the Admin banner: pause-all, the disk watermarks, a stale backup, preflight warnings. */
export async function alerts(deps: AppDeps, now = new Date()): Promise<Alert[]> {
  const s = await getSettings(deps.db);
  const out: Alert[] = [];
  if (s.pauseAll) out.push({ kind: "pause-all", text: "All Runs are paused. Nothing is admitted or resumed until an Admin resumes them." });
  const disk = diskLevel(s.diskUsedPct, s.diskLowPct, s.diskStopPct);
  if (disk === "stop") out.push({ kind: "disk", text: `The host disk is ${s.diskUsedPct}% full: running Runs went back to the queue. Add disk or lower retention.` });
  else if (disk === "low") out.push({ kind: "disk", text: `The host disk is ${s.diskUsedPct}% full: admission and Snapshot builds have stopped. Add disk or lower retention.` });
  const backup = await lastBackupAt(deps);
  // A new Instance gets a day before its first backup is due.
  const due = backup ? now.getTime() - backup.getTime() > BACKUP_STALE_MS : now.getTime() - s.createdAt.getTime() > BACKUP_STALE_MS;
  if (due) out.push({ kind: "backup", text: backup ? "The last backup is more than a day and a half old." : "No backup has been made yet." });
  const pf = await preflight(deps);
  for (const w of pf?.soft ?? []) out.push({ kind: "preflight", text: w });
  return out;
}

/** Everything on the Admin status page. */
export async function statusView(deps: AppDeps, now = new Date()) {
  const { db } = deps;
  const dbOk = await db.execute(sql`select 1`).then(() => true).catch(() => false);
  const launcherOk = await deps.launcher.health().then((h) => h.ok).catch(() => false);
  const [alloc, used] = await Promise.all([allocatableCapacity(deps), deps.queue.usage("runs")]);
  const queued = await db.select({ queuedAt: schema.runs.queuedAt, waitReason: schema.runs.waitReason }).from(schema.runs).where(eq(schema.runs.state, "queued")).orderBy(asc(schema.runs.queuedAt));
  const disk = await deps.launcher.disk(true).catch(() => null);
  const s = await getSettings(db);
  const building = await db.select({ id: schema.snapshots.id }).from(schema.snapshots).where(eq(schema.snapshots.state, "building"));
  const failed = await db
    .select({ id: schema.snapshots.id, workspace: schema.workspaces.name, station: schema.snapshots.failedStation, at: schema.snapshots.createdAt })
    .from(schema.snapshots)
    .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.snapshots.workspaceId))
    .where(and(eq(schema.snapshots.state, "failed"), gt(schema.snapshots.createdAt, new Date(now.getTime() - DAY)), isNull(schema.snapshots.prunedAt)))
    .orderBy(desc(schema.snapshots.createdAt))
    .limit(10);
  const backup = await lastBackupAt(deps);
  const pf = await preflight(deps);
  const head = queued[0]?.queuedAt ?? null;
  return {
    components: [
      { name: "Database", ok: dbOk },
      { name: "Launcher", ok: launcherOk },
      { name: "Runner gateway", ok: true, detail: `${deps.gateway.connectedCount} runners connected` },
    ],
    capacity: { allocatable: alloc, used },
    queue: { depth: queued.length, headWaitMs: head ? now.getTime() - head.getTime() : null, waitReasons: [...new Set(queued.map((q) => q.waitReason).filter(Boolean))] },
    disk: {
      usedPct: disk?.usedPct ?? s.diskUsedPct,
      totalBytes: disk?.totalBytes ?? null,
      lowPct: s.diskLowPct,
      stopPct: s.diskStopPct,
      enforced: pf?.facts.diskQuota ?? false,
      volumes: (disk?.volumes ?? []).sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)).slice(0, 25),
    },
    snapshots: { building: building.length, failedLastDay: failed },
    backup: { lastAt: backup, stale: backup ? now.getTime() - backup.getTime() > BACKUP_STALE_MS : true },
    proxy: { requests: deps.proxyMetrics.requests, errors: deps.proxyMetrics.errors, refused: deps.proxyMetrics.refused, lastError: deps.proxyMetrics.lastError },
    preflight: { hard: pf?.hard ?? [], soft: pf?.soft ?? [] },
    masterKey: "Backups never include the master key. Keep a copy of it somewhere safe: a backup without it can't recover any secret.",
    alerts: await alerts(deps, now),
  };
}
