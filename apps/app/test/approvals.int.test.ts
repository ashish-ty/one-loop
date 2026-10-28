import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let loopId: string;

beforeAll(async () => {
  w = await startRunWorld();
  loopId = await w.createLoop("Plan and propose", {
    steps: [
      {
        id: "plan",
        prompt: fakeScript([
          { call: { tool: "propose_push", args: { message: "Plan" } } },
          { call: { tool: "propose_open_change_request", args: { title: "Plan PR", body: "b" } } },
          { submit: { plan: "do it" } },
        ]),
        output: { plan: "string" },
        proof: [{ schema: true }, { approval: true }],
        gated: [
          { action: "push", ask: true },
          { action: "open_change_request", ask: false },
        ],
      },
    ],
  });
}, 600_000);
afterAll(async () => {
  await w.stop();
});

const answer = (itemId: string, body: unknown) => w.h.app.inject({ method: "POST", url: `/api/inbox/${itemId}/answer`, ...as(w.owner), payload: body as Record<string, unknown> });

describe("approve items", () => {
  it("pauses with one Approve item: one line for the output and one per Proposal that needs a yes", async () => {
    const runId = await w.raise(loopId, "Plan the change");
    const paused = await w.waitFor(runId, ["paused"]);
    const lines = paused.openItem!.payload.lines as Array<{ id: string; type: string; summary: string }>;
    expect(lines.map((l) => l.type)).toEqual(["output", "proposal"]);
    expect(lines[1]!.summary).toBe('If you approve, one-loop will push the Run\'s branch with the commit message "Plan".');
    const proposals = paused.proposals as Array<{ action: string; state: string; summary: string }>;
    expect(proposals.map((p) => [p.action, p.state])).toEqual([["push", "recorded"], ["open_change_request", "approved"]]);

    expect((await answer(paused.openItem!.id, { decisions: { output: { approve: true } } })).statusCode).toBe(400);
    expect((await answer(paused.openItem!.id, { decisions: { output: { approve: false }, [lines[1]!.id]: { approve: true } } })).json().error).toBe("note_required");

    const res = await answer(paused.openItem!.id, { decisions: { output: { approve: false, note: "Plan misses the tests" }, [lines[1]!.id]: { approve: true } } });
    expect(res.statusCode, res.body).toBe(200);
    // The rejection is a failed Proof: the step's Proposals go, and a new Pass gets the note as feedback.
    await expect.poll(async () => (await w.waitFor(runId, ["paused"])).passes.length, { timeout: 120_000 }).toBe(2);
    const again = await w.waitFor(runId, ["paused"]);
    const firstPass = again.passes[0]!;
    expect(firstPass.proofs.find((p) => p.kind === "approval")).toMatchObject({ ok: false });
    expect((again.proposals as Array<{ passId: string; state: string }>).filter((p) => p.passId === firstPass.id).map((p) => p.state)).toEqual(["dropped", "dropped"]);
    const feedback = (await w.h.pool.query("select feedback from passes where id = $1", [again.passes[1]!.id])).rows[0].feedback as string;
    expect(feedback).toContain("Plan misses the tests");
  });

  it("approving every line passes the Proof, leaving the Proposals approved for one-loop to perform", async () => {
    const runId = await w.raise(loopId, "Plan it again");
    const paused = await w.waitFor(runId, ["paused"]);
    const lines = paused.openItem!.payload.lines as Array<{ id: string }>;
    const decisions = Object.fromEntries(lines.map((l) => [l.id, { approve: true }]));
    expect((await answer(paused.openItem!.id, { decisions })).statusCode).toBe(200);
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state).toBe("done");
    expect((done.proposals as Array<{ state: string }>).map((p) => p.state)).toEqual(["approved", "approved"]);
    expect(done.passes[0]!.proofs.map((p) => [p.kind, p.ok])).toEqual([["schema", true], ["approval", true]]);
  });
});
