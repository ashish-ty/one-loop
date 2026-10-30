import { describe, expect, it } from "vitest";
import { EVAL_FIXTURES, outputPasses } from "./live/eval-fixtures.js";
import { capFor, EVAL_MODEL, pairPasses, releaseVerdict, tryOutcome, type EvalTry } from "./live/eval-score.js";

const t = (over: Partial<EvalTry> = {}): EvalTry => ({ runState: "done", stopReason: null, costUsd: 0.2, checkPassed: true, ...over });

describe("Starter Loop eval scoring", () => {
  it("passes a try only when the Run is Done and the expected-outcome check passes", () => {
    expect(tryOutcome(t())).toBe("pass");
    expect(tryOutcome(t({ checkPassed: false }))).toBe("fail");
    expect(tryOutcome(t({ runState: "failed" }))).toBe("fail");
  });

  it("counts a tripped cost cap as a failed try, whatever the Run did after", () => {
    expect(tryOutcome(t({ runState: "paused", stopReason: "max_cost" }))).toBe("fail");
    expect(tryOutcome(t({ runState: "done", stopReason: "max_cost" }))).toBe("fail");
  });

  it("passes a pair at two of three tries", () => {
    expect(pairPasses([t(), t(), t({ checkPassed: false })])).toBe(true);
    expect(pairPasses([t(), t({ runState: "failed" }), t({ stopReason: "max_cost" })])).toBe(false);
    expect(pairPasses([t()])).toBe(false);
    // Two passes settle it: the third try can be skipped to save spend.
    expect(pairPasses([t(), t()])).toBe(true);
  });

  it("blocks the release when any pair fails", () => {
    const pass = { loop: "Develop", harness: "claude-code", tries: [t(), t(), t()] };
    const fail = { loop: "Triage", harness: "opencode", tries: [t({ stopReason: "max_cost" }), t({ checkPassed: false }), t()] };
    expect(releaseVerdict([pass])).toEqual({ ok: true, failed: [] });
    expect(releaseVerdict([pass, fail])).toEqual({ ok: false, failed: ["Triage × opencode"] });
  });

  it("caps each try at $0.50 unless the Loop states a reason for more, and pins the eval model", () => {
    expect(capFor("Develop")).toBe(0.5);
    expect(capFor("Unknown")).toBe(0.5);
    expect(EVAL_MODEL).toBe("deepseek/deepseek-v4-flash-20260731");
  });
});

describe("eval fixtures", () => {
  it("cover every Starter Loop, each with a check", () => {
    expect(EVAL_FIXTURES.map((f) => f.loop).sort()).toEqual(["Develop", "Do a task", "Research", "Triage"]);
  });

  it("judge an output check case-insensitively against the named step", () => {
    const check = { kind: "output" as const, step: "investigate", contains: ["BUG", "greet.sh"] };
    expect(outputPasses(check, { investigate: { verdict: "bug", evidence: "greet.sh echoes an empty name" } })).toBe(true);
    expect(outputPasses(check, { investigate: { verdict: "not-a-bug" } })).toBe(false);
    expect(outputPasses(check, {})).toBe(false);
  });
});
