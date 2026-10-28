import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let askLoop: string;

beforeAll(async () => {
  w = await startRunWorld();
  askLoop = await w.createLoop("Ask first", {
    steps: [
      {
        id: "work",
        prompt: fakeScript([{ call: { tool: "ask_member", args: { question: "Which colour?", suggestions: ["red", "blue"] } } }, { setNext: [{ say: "Thanks, going with it" }, { submit: { colour: "blue" } }] }]),
        output: { colour: "string" },
        proof: [{ schema: true }],
      },
    ],
  });
}, 600_000);
afterAll(async () => {
  await w.stop();
});

const items = async (s = w.owner) => (await w.h.app.inject({ method: "GET", url: "/api/inbox", ...as(s) })).json();

describe("pausing for an answer", () => {
  let runId: string;
  let itemId: string;

  it("pauses with one Answer item for the Owner, stopping the container and releasing the reservation", async () => {
    runId = await w.raise(askLoop, "Paint the shed");
    const paused = await w.waitFor(runId, ["paused"]);
    expect(paused.run).toMatchObject({ state: "paused", reason: "inbox" });
    expect(paused.openItem).toMatchObject({ kind: "answer", payload: { question: "Which colour?", suggestions: ["red", "blue"] } });
    itemId = paused.openItem!.id;
    await expect.poll(() => w.h.deps.launcher.list({ kind: "run", id: runId }), { timeout: 20_000 }).toEqual([]);
    expect((await w.h.pool.query("select count(*)::int as n from reservations where owner_id = $1 and released_at is null", [runId])).rows[0].n).toBe(0);
    const inbox = await items();
    expect(inbox.needsYou).toBe(1);
    expect(inbox.items.filter((i: { tier: string }) => i.tier === "needs_you")).toHaveLength(1);
  });

  it("never has two open Needs-you items for a Run", async () => {
    await expect(w.h.pool.query("insert into inbox_items (recipient_id, tier, kind, run_id, state) values ($1, 'needs_you', 'answer', $2, 'open')", [w.owner.memberId, runId])).rejects.toThrow(/inbox_one_open_per_run/);
  });

  it("lets only the Owner see and answer it: not an Admin, not another Member", async () => {
    const other = await w.h.member("nosy", "contributor");
    expect((await w.h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(other) })).json().openItem).toBeNull();
    expect((await items(other)).needsYou).toBe(0);
    expect((await w.h.app.inject({ method: "POST", url: `/api/inbox/${itemId}/answer`, ...as(w.admin), payload: { text: "red" } })).statusCode).toBe(403);
    expect((await w.h.app.inject({ method: "POST", url: `/api/inbox/${itemId}/answer`, ...as(other), payload: { text: "red" } })).statusCode).toBe(403);
  });

  it("answering resumes the same session in a new container, and paused time doesn't count", async () => {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await w.h.app.inject({ method: "POST", url: `/api/inbox/${itemId}/answer`, ...as(w.owner), payload: { text: "blue" } });
    expect(res.statusCode, res.body).toBe(200);
    expect((await w.h.app.inject({ method: "POST", url: `/api/inbox/${itemId}/answer`, ...as(w.owner), payload: { text: "red" } })).statusCode).toBe(409);
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run).toMatchObject({ state: "done", outputs: { work: { colour: "blue" } } });
    const passes = done.passes as Array<{ sessionId: string }>;
    expect(passes).toHaveLength(1);
    const { rows } = await w.h.pool.query("select payload->>'state' as state from run_events where run_id = $1 and kind = 'state' order by seq", [runId]);
    expect(rows.map((r) => r.state)).toEqual(["queued", "starting", "running", "paused", "queued", "starting", "running", "done"]);
    const t = (await w.h.pool.query("select running_ms, extract(epoch from ended_at - created_at) * 1000 as wall from runs where id = $1", [runId])).rows[0];
    expect(Number(t.running_ms)).toBeLessThan(Number(t.wall) - 2500);
    const fyi = (await items()).items.filter((i: { tier: string; kind: string }) => i.tier === "fyi" && i.kind === "run_done");
    expect(fyi).toHaveLength(1);
  });
});

describe("expiry", () => {
  it("warns a day before, then ends the Run Failed expired", async () => {
    const runId = await w.raise(askLoop, "Paint the fence");
    const paused = await w.waitFor(runId, ["paused"]);
    await w.h.pool.query("update inbox_items set expires_at = now() + interval '12 hours' where id = $1", [paused.openItem!.id]);
    expect((await w.h.deps.engine.expireItems()).warned).toBe(1);
    expect((await w.h.deps.engine.expireItems()).warned).toBe(0);
    expect((await items()).items.some((i: { kind: string; runId: string }) => i.kind === "expiry_warning" && i.runId === runId)).toBe(true);
    await w.h.pool.query("update inbox_items set expires_at = now() - interval '1 minute' where id = $1", [paused.openItem!.id]);
    expect((await w.h.deps.engine.expireItems()).expired).toBe(1);
    const ended = await w.waitFor(runId, ["failed"]);
    expect(ended.run).toMatchObject({ state: "failed", reason: "expired" });
  });
});
