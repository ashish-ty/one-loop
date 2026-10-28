import { describe, expect, it } from "vitest";
import { defaultResolver, flattenSteps, importLoopYaml, readLoopYaml, type LoopDefinition, type LoopResolver } from "@one-loop/domain";
import { STARTER_LOOPS } from "../src/index.js";

/** Parses without checking hand-off targets, for reading a Loop's own fields. */
function load(yaml: string, resolver?: LoopResolver): LoopDefinition {
  const res = importLoopYaml(yaml, resolver);
  if (!res.ok) throw new Error(res.errors.join("\n"));
  return res.definition;
}
const resolver: LoopResolver = {
  ...defaultResolver,
  loopInputs: (name) => {
    const found = STARTER_LOOPS.find((l) => l.name.toLowerCase() === name.toLowerCase());
    return found ? readLoopYaml(found.yaml).inputs : null;
  },
};

describe.each(STARTER_LOOPS.map((l) => [l.name, l.yaml]))("%s", (name, yaml) => {
  it("is a valid Loop with no errors", () => {
    const res = importLoopYaml(yaml, resolver);
    expect(res.ok ? [] : res.errors).toEqual([]);
    expect(load(yaml, resolver).name).toBe(name);
  });

  it("names no Harness or model and never deploys", () => {
    const def = load(yaml, resolver);
    expect(def.harness).toBeNull();
    expect(def.model).toBeNull();
    for (const { step } of flattenSteps(def)) {
      expect(step.harness ?? null).toBeNull();
      expect(step.model ?? null).toBeNull();
      expect(step.gated.map((g) => g.action)).not.toContain("deploy");
    }
  });

  it("gives every Judge a schema or command Proof first", () => {
    for (const { step } of flattenSteps(load(yaml, resolver))) {
      step.proof.forEach((p, i) => {
        if ("judge" in p) expect(step.proof.slice(0, i).some((q) => "schema" in q || "command" in q)).toBe(true);
      });
    }
  });
});

describe("the Starter Loops' rules", () => {
  const def = (n: string) => load(STARTER_LOOPS.find((l) => l.name === n)!.yaml, resolver);

  it("Develop and Triage refuse a Workspace with no Check command; the others don't", () => {
    expect(STARTER_LOOPS.map((l) => [l.name, def(l.name).requiresCheckCommand])).toEqual([
      ["Do a task", false],
      ["Research", false],
      ["Develop", true],
      ["Triage", true],
    ]);
  });

  it("match the spec's Grilling modes and Stop rules", () => {
    expect(def("Triage").grilling).toBe("off");
    expect(def("Do a task").stopRules).toMatchObject({ maxCostUsd: 10, maxFailedProofs: 2 });
    expect(def("Research").stopRules).toMatchObject({ maxCostUsd: 5, maxFailedProofs: 2 });
    expect(def("Develop").stopRules.maxCostUsd).toBe(25);
  });

  it("Triage hands a bug to Develop and is skipped otherwise", () => {
    const steps = flattenSteps(def("Triage"));
    const hand = steps.find((s) => s.step.id === "hand-off")!.step;
    expect(hand.skipIf).toBe('outputs.investigate.verdict != "bug"');
    expect(hand.gated[0]).toMatchObject({ action: "hand_off", loop: "Develop", mapping: { issue: "inputs.issue" } });
  });
});
