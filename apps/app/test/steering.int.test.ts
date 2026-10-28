import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
beforeAll(async () => {
  w = await startRunWorld();
}, 600_000);
afterAll(async () => {
  await w.stop();
});

const note = (runId: string, text: string, interrupt = false, who = w.owner) => w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/notes`, ...as(who), payload: { text, interrupt } });

describe("Steering notes", () => {
  it("only the Owner sends them; notes sent while paused wait, in order, and never answer the Inbox item", async () => {
    const loopId = await w.createLoop("Ask and steer", {
      steps: [{ id: "work", prompt: fakeScript([{ call: { tool: "ask_member", args: { question: "Go?" } } }, { setNext: [{ say: "ok" }, { submit: { done: "yes" } }] }]), output: { done: "string" }, proof: [{ schema: true }] }],
    });
    const runId = await w.raise(loopId, "Steer me");
    const paused = await w.waitFor(runId, ["paused"]);
    expect((await note(runId, "admin note", false, w.admin)).statusCode).toBe(403);
    expect((await note(runId, "First, use tabs.")).statusCode).toBe(201);
    expect((await note(runId, "Second, keep it short.")).statusCode).toBe(201);
    expect((await w.waitFor(runId, ["paused"])).openItem?.id).toBe(paused.openItem!.id);
    await w.h.app.inject({ method: "POST", url: `/api/inbox/${paused.openItem!.id}/answer`, ...as(w.owner), payload: { text: "go" } });
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state).toBe("done");
    const delivered = (await w.h.pool.query("select payload from run_events where run_id = $1 and kind = 'steering_delivered'", [runId])).rows[0].payload;
    expect(delivered.notes.map((n: { text: string }) => n.text)).toEqual(["First, use tabs.", "Second, keep it short."]);
    expect((done.notes as Array<{ deliveredAt: string | null }>).every((n) => n.deliveredAt)).toBe(true);
  });

  it("Interrupt cancels the turn, drops its Proposals, and re-prompts the same step with the note", async () => {
    const loopId = await w.createLoop("Interruptible", {
      steps: [{ id: "work", prompt: fakeScript([{ call: { tool: "propose_push", args: { message: "x" } } }, { hang: true }]), output: { done: "string" }, proof: [{ schema: true }], gated: [{ action: "push", ask: true }] }],
    });
    const runId = await w.raise(loopId, "Interrupt me");
    await w.waitFor(runId, ["running"]);
    await expect.poll(async () => (await w.h.pool.query("select count(*)::int as n from run_events where run_id = $1 and kind = 'tool_call_update'", [runId])).rows[0].n, { timeout: 60_000 }).toBeGreaterThan(0);
    expect((await note(runId, "Stop pushing; just report.", true)).statusCode).toBe(201);
    const done = await w.waitFor(runId, ["done", "failed", "paused"]);
    expect(done.run.state).toBe("done");
    expect((done.proposals as Array<{ state: string }>).map((p) => p.state)).toEqual(["dropped"]);
    expect(done.passes).toHaveLength(1);
    const kinds = (await w.h.pool.query("select kind from run_events where run_id = $1 order by seq", [runId])).rows.map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(["steering_note", "turn_interrupted", "steering_delivered"]));
  });
});
