import type pg from "pg";

/** Arbitrary but fixed key for the orchestrator's session-level advisory lock. */
export const ORCHESTRATOR_LOCK_KEY = 4_211_337;

export interface Leadership {
  readonly isLeader: boolean;
  release(): Promise<void>;
}

/**
 * Tries to take the orchestrator lock on a dedicated connection. The lock lives
 * as long as that connection, so a crashed leader hands over automatically.
 */
export async function acquireLeadership(pool: pg.Pool, key = ORCHESTRATOR_LOCK_KEY): Promise<Leadership> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [key]);
    const isLeader = rows[0]?.locked === true;
    if (!isLeader) {
      client.release();
      return { isLeader, release: async () => {} };
    }
    let released = false;
    return {
      isLeader,
      release: async () => {
        if (released) return;
        released = true;
        try {
          await client.query("select pg_advisory_unlock($1)", [key]);
        } finally {
          client.release();
        }
      },
    };
  } catch (error) {
    client.release();
    throw error;
  }
}
