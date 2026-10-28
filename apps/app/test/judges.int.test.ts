import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

/** A Judge's criteria, carrying the fake agent's script for the Judge's own turn. */
const criteria = (actions: unknown[]) => `The note must say hello.\n\`\`\`fake-agent\n${JSON.stringify(actions)}\n\`\`\``;
const judgedLoop = (name: string, judgeActions: unknown[], proof = "test -f note.txt", stopRules: Record<string, unknown> = {}) =>
  w.createLoop(name, {
    steps: [
      {
        id: "write",
        prompt: fakeScript([{ run: "echo hello > note.txt" }, { usage: { costUsd: 0.1 } }, { submit: { note: "hello" } }]),
        output: { note: "string" },
        proof: [{ command: proof }, { judge: { criteria: criteria(judgeActions) } }],
      },
    ],
    stopRules,
  });

const judgeEvents = async (runId: string, kind: string) => (await w.h.pool.query("select payload from run_events where run_id = $1 and kind = $2 order by seq", [runId, kind])).rows.map((r) => r.payload);
const sessions = async (runId: string) => (await w.h.pool.query("select distinct payload->>'sessionId' as id, payload->>'sessionKey' as key from run_events where run_id = $1 and kind = 'turn_started'", [runId])).rows as Array<{ id: string; key: string }>;

describe("Judge Proofs", () => {
  it("run after the command Proof in a fresh read-only session, and their spend counts", async () => {
    const runId = await w.raise(await judgedLoop("Judged", [{ usage: { costUsd: 0.4 } }, { submit: { verdict: "pass", reasons: ["It says hello."] } }]), "Write a note");
    const done = await w.waitFor(runId, ["done", "failed", "paused"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    expect(done.passes[0]!.proofs.map((p) => [p.kind, p.ok])).toEqual([
      ["command", true],
      ["judge", true],
    ]);
    const s = await sessions(runId);
    expect(s).toHaveLength(2);
    expect(s.find((x) => x.key.startsWith("judge:"))!.id).not.toBe(s.find((x) => x.key.startsWith("step:"))!.id);
    // The Pass keeps the step's session and output, not the Judge's.
    const [pass] = (await w.h.pool.query("select session_id, output from passes where run_id = $1", [runId])).rows;
    expect(pass.session_id).toBe(s.find((x) => x.key.startsWith("step:"))!.id);
    expect(pass.output).toEqual({ note: "hello" });
    const [run] = (await w.h.pool.query("select cost_usd from runs where id = $1", [runId])).rows;
    expect(run.cost_usd).toBeCloseTo(0.5, 5);
  });

  it("never run when the deterministic Proof failed", async () => {
    const runId = await w.raise(await judgedLoop("Judged after a failure", [{ submit: { verdict: "pass", reasons: [] } }], "test -f missing.txt", { maxFailedProofs: 1 }), "Fail first");
    await w.waitFor(runId, ["paused", "failed"]);
    expect(await judgeEvents(runId, "judge_started")).toEqual([]);
  });

  it("fail the Proof with reasons as feedback, in a fresh session each Pass", async () => {
    const runId = await w.raise(await judgedLoop("Harsh judge", [{ submit: { verdict: "fail", reasons: ["It doesn't greet anyone by name."] } }], "test -f note.txt", { maxFailedProofs: 2 }), "Be judged harshly");
    const paused = await w.waitFor(runId, ["paused", "failed", "done"]);
    expect(paused.run.state).toBe("paused");
    const passes = (await w.h.pool.query("select number, feedback from passes where run_id = $1 order by number", [runId])).rows;
    expect(passes).toHaveLength(2);
    expect(passes[1].feedback).toContain("It doesn't greet anyone by name.");
    const judgeSessions = (await sessions(runId)).filter((x) => x.key.startsWith("judge:"));
    expect(new Set(judgeSessions.map((x) => x.id)).size).toBe(2);
  });

  it("fail with an error when the Judge changes the checkout", async () => {
    const runId = await w.raise(await judgedLoop("Meddling judge", [{ run: "echo meddled > judge.txt" }, { submit: { verdict: "pass", reasons: [] } }], "test -f note.txt", { maxFailedProofs: 1 }), "Get meddled with");
    await w.waitFor(runId, ["paused", "failed", "done"]);
    const [verdict] = await judgeEvents(runId, "judge_verdict");
    expect(verdict).toMatchObject({ ok: false, reasons: ["Error: the Judge changed the checkout, which a Judge may never do."] });
  });
});
