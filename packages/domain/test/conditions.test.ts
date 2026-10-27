import { describe, expect, it } from "vitest";
import { conditionRefs, evaluateCondition, parseCondition } from "../src/conditions.js";

const ctx = { inputs: { kind: "bug", count: 3, web: true }, outputs: { triage: { verdict: "bug", evidence: ["x"] } } };

describe("skip conditions", () => {
  it.each([
    ["outputs.triage.verdict != 'bug'", false],
    ["outputs.triage.verdict == 'bug'", true],
    ["inputs.kind == 'bug' && inputs.count > 2", true],
    ["inputs.count >= 4 || !inputs.web", false],
    ["!(inputs.kind == 'feature')", true],
    ["inputs.missing == null", true],
    ["inputs.web == true", true],
    ["inputs.count < 3", false],
    ["inputs.count <= 3", true],
    ['inputs.kind == "bug"', true],
  ])("%s → %s", (src, expected) => {
    expect(evaluateCondition(parseCondition(src), ctx)).toBe(expected);
  });

  it("lists the references a condition reads", () => {
    expect(conditionRefs(parseCondition("outputs.triage.verdict != 'bug' && inputs.kind == 'x'"))).toEqual(["outputs.triage.verdict", "inputs.kind"]);
  });

  it.each(["", "inputs.kind ==", "foo.bar == 1", "inputs.kind = 'x'", "inputs.kind == 'x' extra", "(inputs.kind == 'x'", "inputs..x == 1", "inputs.kind == 'unterminated"])("refuses %j", (src) => {
    expect(() => parseCondition(src)).toThrow();
  });
});
