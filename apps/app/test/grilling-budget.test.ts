import { describe, expect, it } from "vitest";
import { capOf, sessionBudgetUsd } from "../src/grilling/budget.js";

const conv = (over: Partial<Parameters<typeof sessionBudgetUsd>[1]> = {}) => ({ extensionUsed: false, sessionId: null, sessionCosts: {}, ...over });

describe("capOf", () => {
  it("is the Instance's cap, doubled once Keep going is used", () => {
    expect(capOf(3, { extensionUsed: false })).toBe(3);
    expect(capOf(3, { extensionUsed: true })).toBe(6);
  });
});

describe("sessionBudgetUsd", () => {
  it("gives a new session what the other sessions left of the cap", () => {
    expect(sessionBudgetUsd(3, conv({ sessionCosts: { old: 0.39 } }))).toBeCloseTo(2.61);
  });

  it("doesn't count the resumed session's own spend twice: the Harness counts it cumulatively", () => {
    expect(sessionBudgetUsd(3, conv({ sessionId: "live", sessionCosts: { old: 0.39, live: 2.61 } }))).toBeCloseTo(2.61);
  });

  it("grows with Keep going, so the resumed session can go on", () => {
    expect(sessionBudgetUsd(3, conv({ extensionUsed: true, sessionId: "live", sessionCosts: { old: 0.39, live: 2.68 } }))).toBeCloseTo(5.61);
  });

  it("leaves the proxy's metered cost out: Claude Code never sees it", () => {
    expect(sessionBudgetUsd(3, conv({ sessionId: "live", sessionCosts: { live: 1, proxy: 0.2 } }))).toBeCloseTo(3);
  });

  it("never goes below a cent", () => {
    expect(sessionBudgetUsd(1, conv({ sessionCosts: { old: 5 } }))).toBe(0.01);
  });
});
