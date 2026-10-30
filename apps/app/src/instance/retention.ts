import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { and, inArray, isNotNull, lt, ne, schema, sql } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { QUEUES } from "../jobs.js";
import type { RunEngine } from "../runs/engine.js";
import { getSettings } from "./settings.js";

const DAY = 86_400_000;
const BATCH = 500;

export interface RetentionResult {
  runEvents: number;
  logs: number;
  inboxItems: number;
}

/**
 * The retention jobs (operations: retention): ended Runs' events after 180 days (the Run's
 * record and summary stay), their full logs on the data volume after 30, and done Inbox items after 90.
 */
export function registerRetention(deps: AppDeps, engine: RunEngine) {
  const { db, config } = deps;

  /** Runs that ended before the cutoff, a batch at a time. */
  const endedBefore = (cutoff: Date, extra = sql`true`) =>
    db
      .select({ id: schema.runs.id })
      .from(schema.runs)
      .where(and(isNotNull(schema.runs.endedAt), lt(schema.runs.endedAt, cutoff), extra))
      .limit(BATCH);

  async function pruneRunEvents(cutoff: Date): Promise<number> {
    let total = 0;
    for (;;) {
      const runs = await endedBefore(cutoff, sql`exists (select 1 from ${schema.runEvents} e where e.run_id = ${schema.runs.id})`);
      if (!runs.length) return total;
      const res = await db.delete(schema.runEvents).where(inArray(schema.runEvents.runId, runs.map((r) => r.id)));
      total += res.rowCount ?? 0;
    }
  }

  /** Full logs and event payloads live under data/runs/<id>. */
  async function pruneLogs(cutoff: Date): Promise<number> {
    const runs = await db.select({ id: schema.runs.id }).from(schema.runs).where(and(isNotNull(schema.runs.endedAt), lt(schema.runs.endedAt, cutoff)));
    let removed = 0;
    for (const { id } of runs) {
      const dir = join(config.dataDir, "runs", id);
      if (!existsSync(dir)) continue;
      await rm(dir, { recursive: true, force: true });
      removed++;
    }
    return removed;
  }

  async function pruneInbox(cutoff: Date): Promise<number> {
    const res = await db.delete(schema.inboxItems).where(and(ne(schema.inboxItems.state, "open"), lt(schema.inboxItems.createdAt, cutoff)));
    return res.rowCount ?? 0;
  }

  async function apply(now = new Date()): Promise<RetentionResult> {
    const s = await getSettings(db);
    const before = (days: number) => new Date(now.getTime() - days * DAY);
    return {
      runEvents: await pruneRunEvents(before(s.runEventsDays)),
      logs: await pruneLogs(before(s.logsDays)),
      inboxItems: await pruneInbox(before(s.inboxDoneDays)),
    };
  }

  engine.workers.push(async () => {
    await deps.jobs.work(QUEUES.retention, () => apply().then(() => undefined));
    await deps.jobs.schedule(QUEUES.retention, "29 4 * * *");
  });

  return { apply };
}

export type Retention = ReturnType<typeof registerRetention>;
