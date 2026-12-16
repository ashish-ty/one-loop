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

const answer = (itemId: string, body: Record<string, unknown>) => w.h.app.inject({ method: "POST", url: `/api/inbox/${itemId}/answer`, ...as(w.owner), payload: body });

describe("repeating runs", () => {
  it("Implement + Verify share one Harness session across Passes, each Pass getting the failed Proof's feedback", async () => {
    const loopId = await w.createLoop("Fix until green", {
      steps: [
        {
          repeat: {
            until: "verify",
            maxPasses: 5,
            steps: [
              { id: "implement", prompt: fakeScript([{ run: "if [ -f attempt1 ]; then touch fixed.txt; else touch attempt1; fi" }]) },
              { id: "verify", prompt: fakeScript([{ say: "checked" }]), proof: [{ command: "test -f fixed.txt" }] },
            ],
          },
        },
      ],
    });
    const runId = await w.raise(loopId, "Fix it");
    const done = await w.waitFor(runId, ["done", "failed", "paused"]);
    expect(done.run.state).toBe("done");
    expect(done.passes.map((p) => [p.stepId, p.number, p.state])).toEqual([
      ["implement", 1, "passed"],
      ["verify", 1, "failed"],
      ["implement", 2, "passed"],
      ["verify", 2, "passed"],
    ]);
    expect(new Set(done.passes.map((p) => p.sessionId)).size).toBe(1);
    const feedback = (await w.h.pool.query("select feedback from passes where run_id = $1 and step_id = 'implement' and number = 2", [runId])).rows[0].feedback as string;
    expect(feedback).toMatch(/command Proof failed/);
  });
});

describe("Stop rules", () => {
  it("pauses after maxFailedProofs, Continue grants the same again once, and a second hit fails stop-rule", async () => {
    const loopId = await w.createLoop("Always red", { stopRules: { maxFailedProofs: 2 }, steps: [{ id: "try", prompt: fakeScript([{ say: "trying" }]), proof: [{ command: "false" }] }] });
    const runId = await w.raise(loopId, "Try hard");
    const paused = await w.waitFor(runId, ["paused", "failed"]);
    expect(paused.openItem).toMatchObject({ kind: "stop_rule", payload: { rule: "failedProofs" } });
    expect(paused.passes.map((p) => p.state)).toEqual(["failed", "failed"]);
    expect(paused.meters).toMatchObject({ failedProofs: 2, maxFailedProofs: 2 });
    expect((await answer(paused.openItem!.id, {})).statusCode).toBe(400);
    expect((await answer(paused.openItem!.id, { choice: "continue" })).statusCode).toBe(200);
    const ended = await w.waitFor(runId, ["failed"]);
    expect(ended.run).toMatchObject({ state: "failed", reason: "stop-rule" });
    expect(ended.passes).toHaveLength(4);
  });

  it("Give up ends the Run Failed stop-rule", async () => {
    const loopId = await w.createLoop("Red once", { stopRules: { maxFailedProofs: 1 }, steps: [{ id: "try", prompt: fakeScript([{ say: "trying" }]), proof: [{ command: "false" }] }] });
    const runId = await w.raise(loopId, "Try once");
    const paused = await w.waitFor(runId, ["paused"]);
    await answer(paused.openItem!.id, { choice: "give_up" });
    const ended = await w.waitFor(runId, ["failed"]);
    expect(ended.run).toMatchObject({ reason: "stop-rule" });
  });

  it("a cost hit cancels the turn, keeps the session, and a raised budget resumes it", async () => {
    const loopId = await w.createLoop("Costly", {
      stopRules: { maxCostUsd: 0.5 },
      steps: [{ id: "spend", prompt: fakeScript([{ usage: { costUsd: 0.8 } }, { hang: true }]), proof: [{ command: "true" }] }],
    });
    const runId = await w.raise(loopId, "Spend");
    const paused = await w.waitFor(runId, ["paused", "failed"]);
    expect(paused.openItem).toMatchObject({ kind: "raise_budget", payload: { budgetUsd: 0.5 } });
    expect(paused.run.costUsd).toBeCloseTo(0.8);
    const revoked = (await w.h.pool.query("select revoked_reason from container_tokens where owner_id = $1 and kind = 'proxy' order by issued_at limit 1", [runId])).rows[0].revoked_reason;
    expect(revoked).toBe("the Run hit its cost Stop rule");
    expect((await answer(paused.openItem!.id, { budgetUsd: 0.4 })).statusCode).toBe(400);
    expect((await answer(paused.openItem!.id, { budgetUsd: 5 })).statusCode).toBe(200);
    const done = await w.waitFor(runId, ["done", "failed", "paused"]);
    expect(done.run.state).toBe("done");
    expect(done.passes).toHaveLength(1);
    expect(done.meters).toMatchObject({ budgetUsd: 5 });
  });

  it("a cost the model proxy metered outranks the Harness's estimate and trips the cost rule", async () => {
    const loopId = await w.createLoop("Metered", {
      stopRules: { maxCostUsd: 0.5 },
      steps: [{ id: "spend", prompt: fakeScript([{ usage: { costUsd: 0.1 } }, { hang: true }]), proof: [{ command: "true" }] }],
    });
    const runId = await w.raise(loopId, "Spend for real");
    await w.waitFor(runId, ["running"]);
    for (let i = 0; i < 80 && Number((await w.h.pool.query("select cost_usd from runs where id = $1", [runId])).rows[0].cost_usd) < 0.1; i++) await new Promise((r) => setTimeout(r, 250));
    await w.h.deps.costMeter.record({ kind: "run", id: runId }, 0.3);
    expect(Number((await w.h.pool.query("select cost_usd from runs where id = $1", [runId])).rows[0].cost_usd)).toBeCloseTo(0.3);
    await w.h.deps.costMeter.record({ kind: "run", id: runId }, 0.3);
    const paused = await w.waitFor(runId, ["paused", "failed"]);
    expect(paused.openItem).toMatchObject({ kind: "raise_budget", payload: { budgetUsd: 0.5 } });
    expect(paused.run.costUsd).toBeCloseTo(0.6);
  });

  it("running time pauses with a Stop rule hit, and paused time never counts", async () => {
    const loopId = await w.createLoop("Slow", { stopRules: { maxRunningTime: "30m" }, steps: [{ id: "wait", prompt: fakeScript([{ hang: true }]), proof: [{ command: "true" }] }] });
    const runId = await w.raise(loopId, "Wait a while");
    await w.waitFor(runId, ["running"]);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await w.h.deps.engine.checkRunningTime(new Date(Date.now() + 31 * 60_000))).toBeGreaterThanOrEqual(1);
    const paused = await w.waitFor(runId, ["paused"]);
    expect(paused.openItem).toMatchObject({ kind: "stop_rule", payload: { rule: "time" } });
    expect(paused.meters).toMatchObject({ runningLimitMs: 30 * 60_000 });
  });
});
