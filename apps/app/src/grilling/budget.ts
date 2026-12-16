import { METERED_KEY } from "../proxy/cost-meter.js";

/** What a Conversation's cost caps are worked out from. */
export type BudgetView = { extensionUsed: boolean; sessionId: string | null; sessionCosts: Record<string, number> };

const MIN_BUDGET_USD = 0.01;

/** The cap in force: the Instance's, or twice it once Keep going is used. */
export function capOf(cap: number, c: Pick<BudgetView, "extensionUsed">): number {
  return c.extensionUsed ? cap * 2 : cap;
}

/**
 * The Harness's native budget backstop for the session about to run. Claude Code checks it
 * against the session's own cumulative cost, so it is the cap less what *other* sessions
 * spent; subtracting the session's own spend too would count it twice. The proxy's metered
 * cost is left out: it is a different measure from the one Claude Code checks.
 */
export function sessionBudgetUsd(cap: number, c: BudgetView): number {
  const others = Object.entries(c.sessionCosts)
    .filter(([id]) => id !== c.sessionId && id !== METERED_KEY)
    .reduce((sum, [, usd]) => sum + usd, 0);
  return Math.max(MIN_BUDGET_USD, capOf(cap, c) - others);
}
