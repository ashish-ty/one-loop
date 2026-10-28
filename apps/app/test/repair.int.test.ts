import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

// On a Run's branch the start step fails until fixed.txt exists, printing a fake-agent script for the repair
// turn to read from its log: one that fixes it on a "fixable" branch, one that doesn't otherwise.
const startStep = [
  'b=$(git rev-parse --abbrev-ref HEAD)',
  // Proving the Snapshot checks out main: setup drifts only for the Run.
  'if [ "$b" = main ]; then exit 0; fi',
  'case "$b" in *fixable*) script=\'[{"run":"touch fixed.txt"},{"usage":{"costUsd":0.7}},{"submit":{"summary":"Created fixed.txt"}}]\' ;; *) script=\'[{"submit":{"summary":"Tried my best"}}]\' ;; esac',
  'test -f fixed.txt || { printf "\\`\\`\\`fake-agent\\n%s\\n\\`\\`\\`\\n" "$script"; exit 1; }',
].join("\n");

let w: RunWorld;
let loopId: string;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true", startSteps: [startStep] });
  loopId = await w.createLoop("After setup", { steps: [{ id: "work", prompt: fakeScript([{ say: "working" }]), proof: [{ command: "test -f fixed.txt" }] }] });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

const passes = async (runId: string) => (await w.h.pool.query("select step_id, state, session_id from passes where run_id = $1 order by started_at", [runId])).rows;

describe("Setup repair", () => {
  it("runs one repair turn in its own session, keeps its edits and summary, counts its spend, then starts step one", async () => {
    const runId = await w.raise(loopId, "fixable setup");
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    const rows = await passes(runId);
    expect(rows.map((r) => [r.step_id, r.state])).toEqual([
      ["__setup_repair", "passed"],
      ["work", "passed"],
    ]);
    expect(rows[0].session_id).not.toBe(rows[1].session_id);
    const [run] = (await w.h.pool.query("select outputs, cost_usd from runs where id = $1", [runId])).rows;
    expect(run.outputs.__setup_repair).toEqual({ summary: "Created fixed.txt" });
    expect(run.cost_usd).toBeGreaterThanOrEqual(0.7);
    const starts = (await w.h.pool.query("select payload from run_events where run_id = $1 and kind = 'start_steps' order by seq", [runId])).rows.map((r) => r.payload);
    expect(starts.map((p) => [p.ok, p.afterRepair ?? false])).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it("ends the Run setup when the start steps still fail, after exactly one repair turn", async () => {
    const runId = await w.raise(loopId, "broken setup");
    const failed = await w.waitFor(runId, ["failed", "done"]);
    expect(failed.run).toMatchObject({ state: "failed", reason: "setup", errorMessage: "The start steps still fail after the Setup repair turn." });
    expect((await passes(runId)).map((r) => [r.step_id, r.state])).toEqual([["__setup_repair", "failed"]]);
  });
});
