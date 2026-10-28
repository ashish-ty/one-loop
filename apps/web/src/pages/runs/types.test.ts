import { describe, expect, it } from "vitest";
import { stateLabel } from "./types.js";

describe("stateLabel", () => {
  it("adds the reason or wait reason", () => {
    expect(stateLabel({ state: "failed", reason: "proof", waitReason: null })).toBe("Failed · proof");
    expect(stateLabel({ state: "queued", reason: null, waitReason: "host disk low" })).toBe("Queued · host disk low");
    expect(stateLabel({ state: "done", reason: null, waitReason: null })).toBe("Done");
  });
});
