import { describe, expect, it } from "vitest";
import { outputJsonSchema, sampleOutput, validateOutput } from "../src/output.js";

const fields = { verdict: "enum:bug|not-a-bug", evidence: "string[]", repro_command: "string?", score: "number", ok: "boolean" };

describe("step output", () => {
  it("builds a JSON Schema for submit_output", () => {
    expect(outputJsonSchema(fields)).toEqual({
      type: "object",
      properties: {
        verdict: { type: "string", enum: ["bug", "not-a-bug"] },
        evidence: { type: "array", items: { type: "string" } },
        repro_command: { type: "string" },
        score: { type: "number" },
        ok: { type: "boolean" },
      },
      required: ["verdict", "evidence", "score", "ok"],
      additionalProperties: false,
    });
  });

  it("validates a call, naming what's wrong", () => {
    expect(validateOutput(fields, { verdict: "bug", evidence: ["a"], score: 1, ok: true })).toEqual({ ok: true, value: { verdict: "bug", evidence: ["a"], score: 1, ok: true } });
    const bad = validateOutput(fields, { verdict: "maybe", evidence: "a", score: 1 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/verdict.*evidence.*ok/s);
    expect(validateOutput(fields, { verdict: "bug", evidence: [], score: 1, ok: true, extra: 1 }).ok).toBe(false);
  });

  it("makes a sample value that passes", () => {
    expect(validateOutput(fields, sampleOutput(fields)).ok).toBe(true);
  });
});

describe("finding[] output", () => {
  const fields = { findings: "finding[]" };

  it("needs at least one finding, each with a source", () => {
    expect(validateOutput(fields, { findings: [{ claim: "x", source: "a.ts:1" }] }).ok).toBe(true);
    expect(validateOutput(fields, { findings: [] })).toMatchObject({ ok: false, error: /at least one finding/ });
    expect(validateOutput(fields, { findings: [{ claim: "x", source: " " }] })).toMatchObject({ ok: false, error: /needs a source/ });
  });

  it("has a JSON Schema and a sample the schema accepts", () => {
    expect(outputJsonSchema(fields).properties).toMatchObject({ findings: { type: "array", minItems: 1 } });
    expect(validateOutput(fields, sampleOutput(fields)).ok).toBe(true);
  });
});
