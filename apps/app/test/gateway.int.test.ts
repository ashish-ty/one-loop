import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, runMigrations, type Db } from "@one-loop/db";
import { GATEWAY_PROTOCOL_VERSION, type Owner } from "@one-loop/protocol";
import { GatewayClient } from "@one-loop/runner";
import { startPostgres, type TestPostgres } from "@one-loop/test-support";
import { Gateway } from "../src/gateway/gateway.js";
import { DbEventSink } from "../src/gateway/sink.js";
import { TokenStore } from "../src/tokens.js";

let pgc: TestPostgres;
let pool: pg.Pool;
let db: Db;
let tokens: TokenStore;

async function startGateway(port = 0): Promise<{ gateway: Gateway; server: Server; url: string; stop: () => Promise<void> }> {
  const gateway = new Gateway(tokens, new DbEventSink(db));
  const server = createServer();
  gateway.attach(server);
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/gateway`;
  return {
    gateway,
    server,
    url,
    stop: async () => {
      await gateway.shutdown();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

function client(url: string, token: string, owner: Owner, protocolVersion?: number) {
  return new GatewayClient({ url, token, owner, runnerVersion: "test", protocolVersion, minBackoffMs: 50, maxBackoffMs: 200 });
}

const events = async (runId: string) => (await pool.query("select seq, kind, payload from run_events where run_id = $1 order by seq", [runId])).rows as Array<{ seq: number; kind: string; payload: { n: number } }>;

beforeAll(async () => {
  pgc = await startPostgres();
  pool = new pg.Pool({ connectionString: pgc.url });
  await runMigrations(pool);
  db = createDb(pool);
  tokens = new TokenStore(db);
});
afterAll(async () => {
  await pool.end();
  await pgc.stop();
});

describe("Run gateway", () => {
  it("refuses a bad or revoked token", async () => {
    const g = await startGateway();
    try {
      const owner: Owner = { kind: "run", id: randomUUID() };
      const bad = client(g.url, "olg_nope", owner);
      const refused = new Promise<string>((r) => bad.onFatal(r));
      bad.start();
      expect(await refused).toMatch(/refused/);

      const token = await tokens.issue(owner, "gateway");
      await tokens.revoke(owner, "gateway", "container stopped");
      const revoked = client(g.url, token, owner);
      const r2 = new Promise<string>((r) => revoked.onFatal(r));
      revoked.start();
      expect(await r2).toMatch(/refused/);
      expect(await tokens.revokedReason(token, "gateway")).toBe("container stopped");
    } finally {
      await g.stop();
    }
  });

  it("accepts its own protocol and the previous one, and refuses older as too old", async () => {
    const g = await startGateway();
    try {
      for (const v of [GATEWAY_PROTOCOL_VERSION, GATEWAY_PROTOCOL_VERSION - 1]) {
        const owner: Owner = { kind: "run", id: randomUUID() };
        const c = client(g.url, await tokens.issue(owner, "gateway"), owner, v);
        c.start();
        await g.gateway.waitForRunner(owner, 5000);
        c.stop();
      }
      const owner: Owner = { kind: "run", id: randomUUID() };
      const old = client(g.url, await tokens.issue(owner, "gateway"), owner, GATEWAY_PROTOCOL_VERSION - 2);
      const fatal = new Promise<string>((r) => old.onFatal(r));
      old.start();
      expect(await fatal).toBe("too old for this version");
    } finally {
      await g.stop();
    }
  });

  it("carries control calls to the runner over the same socket", async () => {
    const g = await startGateway();
    try {
      const owner: Owner = { kind: "run", id: randomUUID() };
      const c = client(g.url, await tokens.issue(owner, "gateway"), owner);
      c.onControl((p) => ({ got: p.op }));
      c.start();
      await g.gateway.waitForRunner(owner, 5000);
      expect(await g.gateway.control(owner, { op: "ping" })).toEqual({ got: "ping" });
      c.stop();
      await expect(g.gateway.control({ kind: "run", id: randomUUID() }, { op: "ping" })).rejects.toThrow(/no runner/);
    } finally {
      await g.stop();
    }
  });

  it("loses no events when the app is killed and restarted mid-stream", async () => {
    const owner: Owner = { kind: "run", id: randomUUID() };
    const token = await tokens.issue(owner, "gateway");
    const first = await startGateway();
    const port = Number(new URL(first.url).port);
    const c = client(first.url, token, owner);
    c.start();
    await first.gateway.waitForRunner(owner, 5000);

    for (let n = 1; n <= 100; n++) c.emit("agent_message_chunk", { n });
    await new Promise((r) => setTimeout(r, 20));
    await first.stop(); // the app dies with events in flight
    for (let n = 101; n <= 200; n++) c.emit("agent_message_chunk", { n });
    await new Promise((r) => setTimeout(r, 300));
    const second = await startGateway(port); // the app comes back
    try {
      await c.flush(10_000);
      const rows = await events(owner.id);
      expect(rows).toHaveLength(200);
      expect(rows.map((r) => r.payload.n)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
      expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
      c.stop();
    } finally {
      await second.stop();
    }
  });

  it("stores a replayed event once, and a new container continues the Run's numbering", async () => {
    const g = await startGateway();
    try {
      const owner: Owner = { kind: "run", id: randomUUID() };
      const a = client(g.url, await tokens.issue(owner, "gateway"), owner);
      a.start();
      await g.gateway.waitForRunner(owner, 5000);
      a.emit("x", { n: 1 });
      a.emit("x", { n: 2 });
      await a.flush();
      a.stop();
      // After a pause the runner starts fresh with no local state.
      const b = client(g.url, await tokens.issue(owner, "gateway"), owner);
      b.start();
      await g.gateway.waitForRunner(owner, 5000);
      await new Promise((r) => setTimeout(r, 50));
      expect(b.emit("x", { n: 3 })).toBe(3);
      await b.flush();
      expect((await events(owner.id)).map((r) => r.payload.n)).toEqual([1, 2, 3]);
      b.stop();
    } finally {
      await g.stop();
    }
  });
});
