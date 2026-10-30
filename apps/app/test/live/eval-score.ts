/** Starter Loop evals (testing: Starter Loop evals): how tries, pairs and the release are judged. */

/** Every eval try runs this model on OpenRouter, through one-loop's model proxy. */
export const EVAL_MODEL = "deepseek/deepseek-v4-flash-20260731";
export const TRIES = 3;
export const PASSES_NEEDED = 2;
export const DEFAULT_TRY_CAP_USD = 0.5;

/** A Loop that can't fit the default cap raises its own, with the reason beside it. */
export const TRY_CAPS: Record<string, { usd: number; reason: string }> = {};

export const capFor = (loop: string): number => TRY_CAPS[loop]?.usd ?? DEFAULT_TRY_CAP_USD;

export interface EvalTry {
  runState: string;
  /** The Stop rule that tripped, if any: a tripped cost cap fails the try. */
  stopReason: string | null;
  costUsd: number;
  /** The fixture's expected-outcome check. */
  checkPassed: boolean;
}

export interface EvalPair {
  loop: string;
  harness: string;
  tries: EvalTry[];
}

export function tryOutcome(t: EvalTry): "pass" | "fail" {
  if (t.stopReason === "max_cost") return "fail";
  return t.runState === "done" && t.checkPassed ? "pass" : "fail";
}

export const pairPasses = (tries: EvalTry[]): boolean => tries.filter((t) => tryOutcome(t) === "pass").length >= PASSES_NEEDED;

/** A failing pair blocks the release. */
export function releaseVerdict(pairs: EvalPair[]): { ok: boolean; failed: string[] } {
  const failed = pairs.filter((p) => !pairPasses(p.tries)).map((p) => `${p.loop} × ${p.harness}`);
  return { ok: failed.length === 0, failed };
}
