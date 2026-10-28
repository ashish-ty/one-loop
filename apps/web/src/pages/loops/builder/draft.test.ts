import { describe, expect, it } from "vitest";
import { blankLoop, formatFields, getStep, insertStep, parseFields, removeStep, stations, updateRepeat, updateStep, type LoopDraft } from "./draft.js";

const withRepeat = (): LoopDraft => ({
  name: "L",
  steps: [
    { id: "plan", prompt: "p" },
    { repeat: { until: "verify", maxPasses: 5, steps: [{ id: "implement", prompt: "i" }, { id: "verify", prompt: "v" }] } },
    { id: "ship", prompt: "s" },
  ],
});

describe("Loop drafts", () => {
  it("numbers stations across repeating runs", () => {
    expect(stations(withRepeat()).map((s) => [s.number, s.step.id, s.path, s.repeat?.until ?? null])).toEqual([
      [1, "plan", [0], null],
      [2, "implement", [1, 0], "verify"],
      [3, "verify", [1, 1], "verify"],
      [4, "ship", [2], null],
    ]);
  });

  it("inserts a step with a fresh id without changing the original", () => {
    const d = blankLoop();
    const next = insertStep(d, 1);
    expect(next.steps).toHaveLength(2);
    expect((next.steps[1] as { id: string }).id).toBe("step-2");
    expect(d.steps).toHaveLength(1);
  });

  it("edits and removes steps at the top level and inside a repeat", () => {
    let d = updateStep(withRepeat(), [1, 1], { id: "verify", prompt: "check harder" });
    expect(getStep(d, [1, 1]).prompt).toBe("check harder");
    d = updateStep(d, [0], { id: "plan", prompt: "plan more" });
    expect(getStep(d, [0]).prompt).toBe("plan more");
    d = removeStep(d, [1, 0]);
    expect(stations(d).map((s) => s.step.id)).toEqual(["plan", "verify", "ship"]);
    d = removeStep(d, [1, 0]);
    expect(stations(d).map((s) => s.step.id)).toEqual(["plan", "ship"]);
  });

  it("changes a repeating run's settings", () => {
    const d = updateRepeat(withRepeat(), 1, { maxPasses: 8 });
    expect(stations(d)[1]!.repeat!.maxPasses).toBe(8);
  });

  it("reads and writes output fields as name: type lines", () => {
    expect(parseFields("summary: string\nfiles: string[]\n\nok")).toEqual({ summary: "string", files: "string[]", ok: "string" });
    expect(formatFields({ a: "enum:x|y" })).toBe("a: enum:x|y");
  });
});

describe("changedStations", () => {
  it("names steps Grilling added or changed", async () => {
    const { changedStations } = await import("./draft.js");
    const before: LoopDraft = { name: "L", steps: [{ id: "a", prompt: "x" }, { id: "b", prompt: "y" }] };
    const after: LoopDraft = { name: "L", steps: [{ id: "a", prompt: "x" }, { id: "b", prompt: "changed" }, { id: "c", prompt: "new" }] };
    expect([...changedStations(before, after)].sort()).toEqual(["b", "c"]);
  });
});
