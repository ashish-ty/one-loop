import { describe, expect, it } from "vitest";
import { turnFailure } from "../src/grilling/turn-failure.js";

describe("a failed Grilling turn's note", () => {
  it("shows the provider's own words when the Harness streamed them", () => {
    const streamed = "API Error: 403 Key limit exceeded (total limit). $10.00 of $10.00 used; does not reset.";
    expect(turnFailure("Authentication required", streamed)).toBe(`Grilling's turn failed: ${streamed}`);
  });

  it("says what a bare authentication failure usually means, and where to look", () => {
    const note = turnFailure("Authentication required", "");
    expect(note).toMatch(/^Grilling's turn failed: Authentication required\./);
    expect(note).toMatch(/spending limit/);
    expect(note).toMatch(/Admin → Harnesses and models/);
  });

  it("passes any other error through", () => {
    expect(turnFailure("the container exited", "partial words")).toBe("Grilling's turn failed: the container exited");
  });
});
