import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedBasics, seedRun } from "./fixtures.js";
import { as, startHarness, type Harness, type Session } from "./harness.js";
import { appendRunEvent } from "../src/runs/events.js";
import { DbEventSink } from "../src/gateway/sink.js";

let h: Harness;
let owner: Session;
let viewer: Session;
let base: string;
let runId: string;

beforeAll(async () => {
  h = await startHarness();
  owner = await h.member("stream-owner", "contributor");
  viewer = await h.member("stream-viewer", "contributor");
  const basics = await seedBasics(h);
  runId = (await seedRun(h, owner.memberId, basics, { cpus: 1, memoryMb: 512 })).id;
  await h.app.listen({ host: "127.0.0.1", port: 0 });
  base = `http://127.0.0.1:${(h.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await h.stop();
});

const append = (kind: string, payload: unknown) => h.deps.db.transaction((tx) => appendRunEvent(tx, runId, kind, payload));

/** Reads SSE events until `count` have arrived. */
async function readEvents(lastEventId: number | null, count: number, during?: () => Promise<void>): Promise<number[]> {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/runs/${runId}/stream`, { headers: { cookie: `ol_session=${viewer.cookie}`, ...(lastEventId ? { "last-event-id": String(lastEventId) } : {}) }, signal: ctrl.signal });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const seqs: number[] = [];
  let buf = "";
  let started = false;
  while (seqs.length < count) {
    if (!started && during) {
      started = true;
      setTimeout(() => void during(), 50);
    }
    const { value, done } = await reader.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
    for (const m of buf.matchAll(/^id: (\d+)$/gm)) if (!seqs.includes(Number(m[1]))) seqs.push(Number(m[1]));
  }
  ctrl.abort();
  return seqs;
}

describe("live activity over SSE", () => {
  it("replays from Last-Event-ID, then follows new events live, with no gaps or duplicates", async () => {
    for (let i = 1; i <= 5; i++) await append("agent_message_chunk", { i });
    const seqs = await readEvents(2, 6, async () => {
      for (let i = 6; i <= 8; i++) await append("agent_message_chunk", { i });
    });
    expect(seqs).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it("lets every Member watch any Run", async () => {
    expect((await readEvents(null, 8)).length).toBe(8);
    const page = await h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(viewer) });
    expect(page.statusCode).toBe(200);
    expect(page.json().run.isOwner).toBe(false);
  });

  it("caps a large payload in the row and keeps it in full on the data volume", async () => {
    const sink = new DbEventSink(h.deps.db, h.deps.config.dataDir);
    const big = { update: { sessionUpdate: "tool_call_update", rawOutput: "x".repeat(200_000) } };
    await sink.store({ kind: "run", id: runId }, { seq: 1, kind: "tool_call_update", payload: big, at: new Date().toISOString() });
    const events = (await h.app.inject({ method: "GET", url: `/api/runs/${runId}/events`, ...as(viewer) })).json().events as Array<{ kind: string; payload: { truncated?: boolean; key?: string; size?: number } }>;
    const capped = events.find((e) => e.kind === "tool_call_update")!;
    expect(capped.payload).toMatchObject({ truncated: true, key: "runner-1" });
    const full = await h.app.inject({ method: "GET", url: `/api/runs/${runId}/events/runner-1/full`, ...as(viewer) });
    expect(full.json()).toEqual(big);
  });
});
