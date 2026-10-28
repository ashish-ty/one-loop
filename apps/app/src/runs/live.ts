import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";

/** Above this, an event's payload is kept in full on the data volume and capped in the row. */
export const PAYLOAD_CAP_BYTES = 64 * 1024;

export function fullPayloadPath(dataDir: string, runId: string, key: string): string {
  return join(dataDir, "runs", runId, "events", `${key}.json`);
}

/** Caps a large payload: the full JSON goes to the data volume, the row keeps a preview. */
export function capPayload(dataDir: string, runId: string, key: string, payload: unknown): unknown {
  const text = JSON.stringify(payload ?? null);
  if (text.length <= PAYLOAD_CAP_BYTES) return payload;
  try {
    const path = fullPayloadPath(dataDir, runId, key);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  } catch {
    // the preview is still useful without the full copy
  }
  return { truncated: true, size: text.length, key, preview: text.slice(0, 4000) };
}

export function readFullPayload(dataDir: string, runId: string, key: string): string | null {
  try {
    return readFileSync(fullPayloadPath(dataDir, runId, key), "utf8");
  } catch {
    return null;
  }
}

type Listener = (seq: number) => void;

/**
 * Fans Postgres NOTIFY on run_events out to live views. One LISTEN connection per app;
 * subscribers re-read from the DB, so a missed notification only delays, never loses.
 */
export class RunEventHub {
  private client: pg.PoolClient | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();
  private starting: Promise<void> | null = null;

  constructor(private readonly pool: pg.Pool) {}

  private ensure(): Promise<void> {
    this.starting ??= (async () => {
      const client = await this.pool.connect();
      client.on("notification", (msg) => {
        const [runId, seq] = (msg.payload ?? "").split(":");
        if (!runId) return;
        for (const l of this.listeners.get(runId) ?? []) l(Number(seq));
      });
      client.on("error", () => {
        this.client = null;
        this.starting = null;
      });
      await client.query("LISTEN run_events");
      this.client = client;
    })();
    return this.starting;
  }

  async subscribe(runId: string, listener: Listener): Promise<() => void> {
    await this.ensure();
    let set = this.listeners.get(runId);
    if (!set) this.listeners.set(runId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(runId);
    };
  }

  async stop(): Promise<void> {
    const c = this.client;
    this.client = null;
    this.starting = null;
    if (c) {
      await c.query("UNLISTEN run_events").catch(() => undefined);
      c.release();
    }
  }
}
