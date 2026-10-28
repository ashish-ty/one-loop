import { sql, type Db } from "@one-loop/db";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Serialises writers of one Run's event sequence for the rest of the transaction. */
export async function lockRunEvents(tx: Tx | Db, runId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${runId}, 7))`);
}

/** Appends one of one-loop's own events, in the same transaction as the change it describes. */
export async function appendRunEvent(tx: Tx, runId: string, kind: string, payload: unknown): Promise<number> {
  await lockRunEvents(tx, runId);
  const res = await tx.execute<{ seq: number }>(sql`
    insert into run_events (run_id, seq, source, kind, payload)
    values (${runId}, coalesce((select max(seq) from run_events where run_id = ${runId}), 0) + 1, 'one-loop', ${kind}, ${JSON.stringify(payload ?? null)}::jsonb)
    returning seq`);
  const seq = res.rows[0]!.seq;
  await tx.execute(sql`select pg_notify('run_events', ${`${runId}:${seq}`})`);
  return seq;
}
