import type { Owner } from "@one-loop/protocol";

/**
 * Where the proxy's metered cost lives in a Run's or Conversation's sessionCosts. Session
 * ids are UUIDs, so this key never collides with one.
 */
export const METERED_KEY = "proxy";

/** Claude Code prices tokens from its own Claude price list; only Claude models get a right figure. */
const CLAUDE_MODEL = /claude|^anthropic\//i;

type Costs = Record<string, number>;

/** sessionCosts with one more metered charge added; the input is left as it was. */
export function addMeteredCost(costs: Costs, usd: number): Costs {
  return { ...costs, [METERED_KEY]: (costs[METERED_KEY] ?? 0) + usd };
}

/**
 * The cost of record: what the provider charged, once the proxy has metered anything for
 * this owner; until then, the Harnesses' own cumulative figures per session, summed.
 */
export function totalCost(costs: Costs): number {
  if (METERED_KEY in costs) return costs[METERED_KEY]!;
  return Object.values(costs).reduce((sum, usd) => sum + usd, 0);
}

/**
 * Claude Code's native maxBudgetUsd, a backstop only. It checks Claude Code's own estimate,
 * which for a non-Claude model (say DeepSeek on OpenRouter) is many times the real charge
 * and would stop the turn far too early, so those models get none; one-loop's cap still holds.
 */
export function nativeBudgetUsd(model: string | null | undefined, usd: number): number | undefined {
  return !model || CLAUDE_MODEL.test(model) ? usd : undefined;
}

type Handler = (ownerId: string, usd: number) => Promise<void>;

/** The proxy reports what each response cost; whoever owns the token accounts for it. */
export class CostMeter {
  private readonly handlers = new Map<Owner["kind"], Handler>();

  on(kind: Owner["kind"], handler: Handler): void {
    this.handlers.set(kind, handler);
  }

  async record(owner: Owner, usd: number): Promise<void> {
    const handler = this.handlers.get(owner.kind);
    if (!handler) return;
    try {
      await handler(owner.id, usd);
    } catch (error) {
      console.error(`cost meter: couldn't record $${usd} for ${owner.kind} ${owner.id}`, error);
    }
  }
}
