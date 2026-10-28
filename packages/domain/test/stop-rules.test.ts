import { describe, expect, it } from "vitest";
import { durationMs, effectiveLimit } from "../src/stop-rules.js";

describe("Stop rule limits", () => {
  it("reads durations", () => {
    expect(durationMs("90m")).toBe(90 * 60_000);
    expect(durationMs("4h")).toBe(4 * 3_600_000);
    expect(durationMs("2d")).toBe(2 * 86_400_000);
    expect(durationMs(null)).toBeNull();
    expect(durationMs("soon")).toBeNull();
  });

  it("adds the allowance Continue grants: the same again", () => {
    expect(effectiveLimit(10, {}, "passes")).toBe(10);
    expect(effectiveLimit(10, { passesGranted: 1 }, "passes")).toBe(20);
    expect(effectiveLimit(2, { failedProofsGranted: 1 }, "failedProofs")).toBe(4);
  });
});
