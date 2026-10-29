import { describe, expect, it } from "vitest";
import { exportLoopYaml, importLoopYaml, loopDefinitionSchema, readLoopYaml, validateLoop, type LoopDefinition, type LoopResolver } from "../src/loop.js";

const develop: LoopDefinition = loopDefinitionSchema.parse({
  name: "Develop",
  description: "Plan, implement and open a PR",
  grilling: "optional",
  harness: null,
  model: null,
  askMember: true,
  inputs: [
    { name: "request", type: "string", required: true },
    { name: "repo", type: "repo", required: true },
    { name: "base", type: "branch", default: "@default" },
    { name: "issue", type: "issue_url", required: false },
  ],
  stopRules: { maxPasses: 10, maxCostUsd: 25, maxFailedProofs: 2, maxRunningTime: "4h" },
  steps: [
    { id: "plan", prompt: "Plan the change in the Brief", tools: { allow: ["Read", "Grep"], deny: [] }, output: { steps: "string[]", files: "string[]", risks: "string[]" }, proof: [{ schema: true }, { approval: true }] },
    {
      repeat: {
        until: "verify",
        maxPasses: 10,
        steps: [
          { id: "implement", prompt: "Implement {{outputs.plan.steps}}" },
          { id: "verify", prompt: "Run the checks", proof: [{ command: "@check" }, { judge: { criteria: "The change meets the Brief", model: null } }] },
        ],
      },
    },
    {
      id: "open-pr",
      prompt: "Summarise the change for the PR",
      skipIf: "inputs.issue == null && false",
      output: { title: "string", body: "string" },
      gated: [{ action: "push", ask: true }, { action: "open_change_request", ask: true }],
      proof: [{ schema: true }],
    },
  ],
});

const resolver: LoopResolver = {
  loopInputs: (name) => (name === "Develop" ? develop.inputs : null),
  capabilities: (harness) => (harness === "limited" ? new Set(["schema_output"]) : new Set(["resume", "web_tools", "schema_output"])),
};

const withSteps = (steps: unknown[], over: Record<string, unknown> = {}) => loopDefinitionSchema.parse({ ...develop, ...over, steps });
const errors = (d: LoopDefinition) => validateLoop(d, resolver).errors;

describe("validateLoop: refusals", () => {
  it("accepts the Develop Loop", () => {
    expect(validateLoop(develop, resolver)).toEqual({ errors: [], warnings: [] });
  });

  it("refuses no steps", () => {
    expect(errors(withSteps([]))).toEqual([expect.stringMatching(/at least one step/)]);
  });

  it("refuses a step with no Proof, except a non-last step inside a repeating run", () => {
    expect(errors(withSteps([{ id: "a", prompt: "x" }]))).toEqual([expect.stringMatching(/Step "a" has no Proof/)]);
    expect(errors(withSteps([{ repeat: { until: "b", maxPasses: 3, steps: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] } }]))).toEqual([expect.stringMatching(/Step "b" has no Proof/)]);
  });

  it("refuses a Judge with no command or schema Proof before it", () => {
    expect(errors(withSteps([{ id: "a", prompt: "x", proof: [{ judge: { criteria: "good" } }] }]))).toEqual([expect.stringMatching(/Judge.*never stands alone/)]);
    expect(errors(withSteps([{ id: "a", prompt: "x", proof: [{ judge: { criteria: "good" } }, { command: "make test" }] }]))).toEqual([expect.stringMatching(/Judge.*never stands alone/)]);
    expect(errors(withSteps([{ id: "a", prompt: "x", proof: [{ approval: true }, { judge: { criteria: "good" } }] }]))).toEqual([expect.stringMatching(/Judge.*never stands alone/)]);
  });

  it("refuses a schema Proof with no output fields", () => {
    expect(errors(withSteps([{ id: "a", prompt: "x", proof: [{ schema: true }] }]))).toEqual([expect.stringMatching(/schema Proof but no output fields/)]);
  });

  it("refuses an empty command", () => {
    expect(errors(withSteps([{ id: "a", prompt: "x", proof: [{ command: "  " }] }]))).toEqual([expect.stringMatching(/empty command/)]);
  });

  it("refuses a hand-off missing a required target input, or to an unknown Loop", () => {
    const handOff = (mapping: Record<string, string>, loop = "Develop") => withSteps([{ id: "a", prompt: "x", output: { v: "string" }, proof: [{ schema: true }], gated: [{ action: "hand_off", loop, mapping, ask: true }] }]);
    expect(errors(handOff({ request: "outputs.a.v" }))).toEqual([expect.stringMatching(/hand-off to Develop doesn't fill its required input "repo"/)]);
    expect(errors(handOff({ request: "outputs.a.v", repo: "inputs.repo" }))).toEqual([]);
    expect(errors(handOff({ request: "outputs.a.v", repo: "inputs.repo" }, "Nope"))).toEqual([expect.stringMatching(/unknown Loop "Nope"/)]);
    expect(errors(handOff({ request: "outputs.a.v", repo: "inputs.repo", bogus: "inputs.repo" }))).toEqual([expect.stringMatching(/no input "bogus"/)]);
  });

  it("refuses a step needing a Harness capability that can't be emulated", () => {
    const d = withSteps([{ repeat: { until: "b", maxPasses: 3, steps: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y", proof: [{ command: "true" }] }] } }], { harness: "limited" });
    expect(errors(d)).toEqual([expect.stringMatching(/needs session resume, which limited can't provide/)]);
    const web = withSteps([{ id: "a", prompt: "x", webAccess: true, proof: [{ command: "true" }] }], { harness: "limited" });
    expect(errors(web)).toEqual([expect.stringMatching(/web tools/)]);
  });

  it("refuses duplicate step ids, a bad repeat target, and bad skip conditions", () => {
    expect(errors(withSteps([{ id: "a", prompt: "x", proof: [{ command: "t" }] }, { id: "a", prompt: "y", proof: [{ command: "t" }] }]))).toEqual([expect.stringMatching(/step id "a" is used twice/)]);
    expect(errors(withSteps([{ repeat: { until: "zzz", maxPasses: 3, steps: [{ id: "a", prompt: "x", proof: [{ command: "t" }] }] } }]))).toEqual([expect.stringMatching(/repeats until "zzz"/)]);
    expect(errors(withSteps([{ id: "a", prompt: "x", skipIf: "inputs.kind ==", proof: [{ command: "t" }] }]))).toEqual([expect.stringMatching(/skip condition/)]);
    expect(errors(withSteps([{ id: "a", prompt: "x", skipIf: "outputs.later.v == 1", proof: [{ command: "t" }] }, { id: "later", prompt: "y", output: { v: "number" }, proof: [{ schema: true }] }]))).toEqual([
      expect.stringMatching(/reads outputs.later.v/),
    ]);
    expect(errors(withSteps([{ id: "a", prompt: "x", skipIf: "inputs.nope == 1", proof: [{ command: "t" }] }]))).toEqual([expect.stringMatching(/reads inputs.nope/)]);
  });

  it("refuses a prompt that reads an output no earlier step makes", () => {
    expect(errors(withSteps([{ id: "a", prompt: "use {{outputs.ghost.x}}", proof: [{ command: "t" }] }]))).toEqual([expect.stringMatching(/reads outputs.ghost.x/)]);
  });

  it("refuses a deploy without an Environment", () => {
    expect(errors(withSteps([{ id: "a", prompt: "x", proof: [{ command: "t" }], gated: [{ action: "deploy", environment: "", ask: true }] }]))).toEqual([expect.stringMatching(/deploy names no Environment/)]);
  });

  it("refuses a step override inside a repeating run", () => {
    const d = withSteps([{ repeat: { until: "b", maxPasses: 3, steps: [{ id: "a", prompt: "x", model: "other" }, { id: "b", prompt: "y", proof: [{ command: "t" }] }] } }]);
    expect(errors(d)).toEqual([expect.stringMatching(/inside a repeating run can't override/)]);
  });
});

describe("validateLoop: warnings", () => {
  it("warns when a Gated action doesn't ask the Owner", () => {
    const d = withSteps([{ id: "a", prompt: "x", proof: [{ command: "t" }], gated: [{ action: "push", ask: false }] }]);
    expect(validateLoop(d, resolver)).toEqual({ errors: [], warnings: [expect.stringMatching(/push.*without asking/)] });
  });
});

describe("YAML", () => {
  it("round-trips one version exactly", () => {
    const yaml = exportLoopYaml(develop);
    expect(yaml.startsWith("oneLoop: 1\nname: Develop\n")).toBe(true);
    const back = importLoopYaml(yaml, resolver);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.definition).toEqual(develop);
  });

  it("validates an import with the save rules", () => {
    const res = importLoopYaml("oneLoop: 1\nname: Empty\nsteps: []\n", resolver);
    expect(res).toEqual({ ok: false, errors: [expect.stringMatching(/at least one step/)] });
  });

  it("refuses malformed YAML, a missing version marker, or a bad shape", () => {
    expect(importLoopYaml("name: [", resolver).ok).toBe(false);
    expect(importLoopYaml("name: X\nsteps: []\n", resolver)).toEqual({ ok: false, errors: [expect.stringMatching(/oneLoop: 1/)] });
    const bad = importLoopYaml("oneLoop: 1\nname: X\ngrilling: sometimes\nsteps: []\n", resolver);
    expect(bad.ok).toBe(false);
  });
});

describe("Starter Loop fields", () => {
  it("lets a step's web access follow one of the Loop's inputs, and only those", () => {
    const base = { name: "W", inputs: [{ name: "web_access", type: "choice", choices: ["yes", "no"] }], steps: [{ id: "s", prompt: "p", proof: [{ schema: true }], output: { a: "string" }, webAccess: "inputs.web_access" }] };
    expect(validateLoop(loopDefinitionSchema.parse(base)).errors).toEqual([]);
    const wrong = loopDefinitionSchema.parse({ ...base, steps: [{ ...base.steps[0], webAccess: "inputs.nope" }] });
    expect(validateLoop(wrong).errors.join(" ")).toMatch(/inputs.nope, which isn't one of the Loop's inputs/);
  });

  it("reads YAML against the schema alone", () => {
    const def = readLoopYaml("oneLoop: 1\nname: R\nrequiresCheckCommand: true\nsteps: []\n");
    expect(def).toMatchObject({ name: "R", requiresCheckCommand: true });
    expect(() => readLoopYaml("oneLoop: 1\nsteps: []\n")).toThrow();
  });
});

describe("deploy spans", () => {
  const deploy = (id: string, environment: string) => ({ id, prompt: "p", output: { a: "string" }, proof: [{ schema: true }], gated: [{ action: "deploy", environment, ask: true }] });
  it("refuses a repeating run that deploys to two Environments", () => {
    const def = loopDefinitionSchema.parse({ name: "Two envs", steps: [{ repeat: { until: "b", steps: [deploy("a", "qa"), deploy("b", "uat")] } }] });
    expect(validateLoop(def).errors.join(" ")).toMatch(/deploys to qa and uat; a span names one Environment/);
  });

  it("allows separate steps to deploy to different Environments", () => {
    const def = loopDefinitionSchema.parse({ name: "Two spans", steps: [deploy("a", "qa"), deploy("b", "uat")] });
    expect(validateLoop(def).errors).toEqual([]);
  });
});
