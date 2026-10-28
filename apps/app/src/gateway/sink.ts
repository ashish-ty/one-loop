import { eq, schema, sql, type Db } from "@one-loop/db";
import type { Owner, RunnerEvent } from "@one-loop/protocol";
import { lockRunEvents } from "../runs/events.js";
import { redactDeep } from "../redact.js";
import { capPayload } from "../runs/live.js";

export type StoreResult = "stored" | "duplicate" | "gap";

/** Where runner events land. Runs write run_events; other owners plug in their own. */
export interface EventSink {
  lastSeq(owner: Owner): Promise<number>;
  store(owner: Owner, event: RunnerEvent): Promise<StoreResult>;
}

/**
 * Stores each runner seq exactly once, in order, as the Run's next run_events row.
 * A replayed seq is a duplicate; a skipped one is a gap the runner must fill first.
 */
export class DbEventSink implements EventSink {
  constructor(
    private readonly db: Db,
    private readonly dataDir = "/var/lib/one-loop",
    /** The secrets to scrub for an owner, on top of the runner's own scrubbing. */
    private readonly secretsFor: (owner: Owner) => Promise<string[]> = async () => [],
  ) {}

  async lastSeq(owner: Owner): Promise<number> {
    const [row] = await this.db
      .select({ lastSeq: schema.runnerCursors.lastSeq })
      .from(schema.runnerCursors)
      .where(sql`${schema.runnerCursors.ownerKind} = ${owner.kind} and ${schema.runnerCursors.ownerId} = ${owner.id}`);
    return row?.lastSeq ?? 0;
  }

  async store(owner: Owner, event: RunnerEvent): Promise<StoreResult> {
    const payload = redactDeep(event.payload, await this.secretsFor(owner));
    return this.db.transaction(async (tx) => {
      await tx.insert(schema.runnerCursors).values({ ownerKind: owner.kind, ownerId: owner.id, lastSeq: 0 }).onConflictDoNothing();
      const [cur] = await tx
        .select()
        .from(schema.runnerCursors)
        .where(sql`${schema.runnerCursors.ownerKind} = ${owner.kind} and ${schema.runnerCursors.ownerId} = ${owner.id}`)
        .for("update");
      const last = cur?.lastSeq ?? 0;
      if (event.seq <= last) return "duplicate";
      if (event.seq !== last + 1) return "gap";
      if (owner.kind === "run") {
        await lockRunEvents(tx, owner.id);
        await tx.execute(sql`
          insert into run_events (run_id, seq, source, kind, payload, at)
          values (${owner.id}, coalesce((select max(seq) from run_events where run_id = ${owner.id}), 0) + 1, 'runner', ${event.kind}, ${JSON.stringify(capPayload(this.dataDir, owner.id, `runner-${event.seq}`, payload) ?? null)}::jsonb, ${event.at})`);
        await tx.execute(sql`select pg_notify('run_events', ${`${owner.id}:${event.seq}`})`);
      }
      await tx
        .update(schema.runnerCursors)
        .set({ lastSeq: event.seq, updatedAt: new Date() })
        .where(sql`${schema.runnerCursors.ownerKind} = ${owner.kind} and ${schema.runnerCursors.ownerId} = ${owner.id}`);
      return "stored";
    });
  }
}

export async function runEventCount(db: Db, runId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.runEvents).where(eq(schema.runEvents.runId, runId));
  return r?.n ?? 0;
}
