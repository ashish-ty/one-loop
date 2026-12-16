import { durationMs, effectiveLimit, type StopRule } from "@one-loop/domain";
import { and, eq, schema, sql } from "@one-loop/db";
import type { RunnerEvent, TurnEnded } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { InboxError, type InboxRow } from "../inbox/service.js";
import { getSettings } from "../instance/settings.js";
import { QUEUES } from "../jobs.js";
import { runOwner } from "./container.js";
import { isSideSession, type PassRow, type ResumeAction, type RunCtx, type RunEngine, type RunRow } from "./engine.js";
import { appendRunEvent } from "./events.js";
import { addMeteredCost, totalCost } from "../proxy/cost-meter.js";

const RULE_TEXT: Record<StopRule, string> = {
  passes: "It used up its Passes",
  failedProofs: "Its step failed its Proof too many times",
  time: "It ran out of running time",
  cost: "It reached its cost limit",
};

interface PendingStop {
  kind: "cost" | "time";
  [k: string]: unknown;
}

/** Where a repeating run starts in the flat step list. */
function blockStart(ctx: RunCtx, index: number): number {
  const repeat = ctx.steps[index]!.repeat;
  if (!repeat) return index;
  let i = index;
  while (i > 0 && ctx.steps[i - 1]!.repeat === repeat) i--;
  return i;
}

export async function runningTimeLimitMs(deps: AppDeps, ctx: RunCtx): Promise<number> {
  return durationMs(ctx.def.stopRules.maxRunningTime) ?? (await getSettings(deps.db)).defaultMaxRunningMinutes * 60_000;
}

export function costLimit(ctx: RunCtx): number {
  return ctx.run.allowances.costUsd ?? ctx.def.stopRules.maxCostUsd;
}

/**
 * Stop rules: Passes, failed Proofs, running time and cost. A rule never ends a Run by
 * itself: it pauses for the Owner. Continue grants the same allowance once; a second
 * hit, or Give up, fails the Run `stop-rule`. Cost pauses ask for a bigger budget instead.
 */
export function registerStopRules(deps: AppDeps, engine: RunEngine): void {
  /** Pauses for a Stop rule, unless it was already continued once: then the Run fails. */
  async function hit(ctx: RunCtx, rule: StopRule, detail: Record<string, unknown>, resume: ResumeAction): Promise<void> {
    const hits = ctx.run.allowances[`${rule}Hits`] ?? 0;
    if (hits >= 1) return engine.end(ctx.run, "failed", "stop-rule", `${RULE_TEXT[rule]} again after Continue.`);
    await deps.db.update(schema.runs).set({ allowances: { ...ctx.run.allowances, [`${rule}Hits`]: hits + 1 } }).where(eq(schema.runs.id, ctx.run.id));
    await engine.pause({ ...ctx.run, allowances: { ...ctx.run.allowances, [`${rule}Hits`]: hits + 1 } }, "inbox", { kind: "stop_rule", payload: { rule, text: RULE_TEXT[rule], ...detail } }, resume);
  }

  engine.failureListeners.push(async (ctx: RunCtx, pass: PassRow, feedback: string, reason) => {
    if (reason === "error") return "continue";
    const flat = ctx.steps[ctx.run.stepIndex]!;
    const countPasses = async (stepId: string, onlyFailed: boolean) => {
      const [r] = await deps.db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.passes)
        .where(and(eq(schema.passes.runId, ctx.run.id), eq(schema.passes.stepId, stepId), ...(onlyFailed ? [eq(schema.passes.state, "failed")] : [])));
      return r?.n ?? 0;
    };
    if (flat.repeat) {
      // A repeating run goes again from its first step, in the same session, with the feedback.
      const start = blockStart(ctx, ctx.run.stepIndex);
      const used = await countPasses(ctx.steps[start]!.step.id, false);
      await deps.db.update(schema.runs).set({ stepIndex: start }).where(eq(schema.runs.id, ctx.run.id));
      const moved = { ...ctx, run: { ...ctx.run, stepIndex: start } };
      const limit = effectiveLimit(Math.min(flat.repeat.maxPasses, ctx.def.stopRules.maxPasses), ctx.run.allowances, "passes");
      if (used >= limit) {
        await hit(moved, "passes", { used, limit, stepId: flat.repeat.until }, { kind: "retry", feedback });
        return "handled";
      }
      await engine.startPass(moved, feedback);
      return "handled";
    }
    const failed = await countPasses(pass.stepId, true);
    const limit = effectiveLimit(ctx.def.stopRules.maxFailedProofs, ctx.run.allowances, "failedProofs");
    if (failed >= limit) {
      await hit(ctx, "failedProofs", { failed, limit, stepId: pass.stepId }, { kind: "retry", feedback });
      return "handled";
    }
    await engine.startPass(ctx, feedback);
    return "handled";
  });

  /** Pauses for a tripped cost or time rule, continuing the interrupted Pass on resume. */
  async function pauseFor(ctx: RunCtx, pass: PassRow | null, pending: PendingStop): Promise<void> {
    await deps.db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, ctx.run.id));
    const run = { ...ctx.run, pendingStop: null };
    const resume: ResumeAction = pass ? { kind: "continue", passId: pass.id, text: "You were paused by a Stop rule and can carry on now. Continue the step where you left off." } : { kind: "advance" };
    if (pending.kind === "cost") {
      await engine.pause(run, "inbox", { kind: "raise_budget", payload: { costUsd: run.costUsd, budgetUsd: costLimit(ctx), stepId: pass?.stepId ?? null } }, resume);
    } else {
      await hit({ ...ctx, run }, "time", { runningMs: run.runningMs, stepId: pass?.stepId ?? null }, resume);
    }
  }

  // A tripped cost or time rule cancels the turn; when it ends, the Run pauses for it.
  engine.turnEndListeners.push(async (ctx: RunCtx, pass: PassRow, _t: TurnEnded) => {
    const pending = ctx.run.pendingStop as PendingStop | null;
    if (!pending) return "continue";
    await pauseFor(ctx, pass, pending);
    return "handled";
  });

  async function trip(run: RunRow, pending: PendingStop, reason: string): Promise<void> {
    const claimed = await deps.db
      .update(schema.runs)
      .set({ pendingStop: pending })
      .where(and(eq(schema.runs.id, run.id), eq(schema.runs.state, "running"), sql`${schema.runs.pendingStop} is null`))
      .returning({ id: schema.runs.id });
    if (!claimed.length) return;
    await engine.log(run.id, "stop_rule_tripped", { ...pending, reason });
    // The model proxy is the hard stop: the token is refused from now on.
    if (pending.kind === "cost") await deps.tokens.revoke(runOwner(run.id), "proxy", "the Run hit its cost Stop rule");
    const res = (await deps.gateway.control(runOwner(run.id), { op: "cancel", reason }).catch(() => ({ cancelled: false }))) as { cancelled: boolean };
    if (res.cancelled) return;
    // No turn was running: nothing will end, so pause now.
    const ctx = await engine.load(run.id);
    if (!ctx || ctx.run.state !== "running") return;
    const [pass] = await deps.db
      .select()
      .from(schema.passes)
      .where(and(eq(schema.passes.runId, run.id), eq(schema.passes.state, "running")))
      .orderBy(sql`${schema.passes.startedAt} desc`)
      .limit(1);
    await pauseFor(ctx, pass ?? null, pending);
  }

  // Cost: each session reports its cumulative cost; the Run's cost is their sum.
  engine.eventListeners.push(async (runId: string, event: RunnerEvent) => {
    const p = (event.payload ?? {}) as { turnId?: string; sessionId?: string; sessionKey?: string; update?: { cost?: { amount: number } } };
    if (event.kind === "turn_started" && p.turnId && p.sessionId) {
      // A Judge's session is its own; the Pass keeps the step's.
      if (isSideSession(p.sessionKey)) return;
      // Turn ids are "<pass id>.<n>"; anything else isn't a Run's turn.
      const passId = p.turnId.split(".")[0]!;
      if (/^[0-9a-f-]{36}$/i.test(passId)) await deps.db.update(schema.passes).set({ sessionId: p.sessionId }).where(eq(schema.passes.id, passId));
      return;
    }
    const amount = p.update?.cost?.amount;
    if (event.kind !== "usage_update" || amount === undefined || !p.turnId) return;
    const turnId = p.turnId;
    await applyRunCosts(runId, async (costs) => {
      const [pass] = await deps.db.select({ sessionId: schema.passes.sessionId }).from(schema.passes).where(eq(schema.passes.id, turnId.split(".")[0]!));
      const key = p.sessionId ?? pass?.sessionId ?? turnId;
      return { ...costs, [key]: Math.max(amount, costs[key] ?? 0) };
    });
  });

  // What the model proxy metered from the provider's own charge outranks the Harness's estimate.
  deps.costMeter.on("run", (runId, usd) => applyRunCosts(runId, async (costs) => addMeteredCost(costs, usd)));

  /** Records a cost change for a running Run and trips its cost Stop rule at the limit. */
  async function applyRunCosts(runId: string, change: (costs: Record<string, number>) => Promise<Record<string, number>>): Promise<void> {
    await engine.serial(runId, async () => {
      const ctx = await engine.load(runId);
      if (!ctx || ctx.run.state !== "running") return;
      const sessionCosts = await change(ctx.run.sessionCosts);
      const costUsd = totalCost(sessionCosts);
      await deps.db.transaction(async (tx) => {
        await tx.update(schema.runs).set({ sessionCosts, costUsd }).where(eq(schema.runs.id, runId));
        await appendRunEvent(tx, runId, "cost", { costUsd, budgetUsd: costLimit(ctx) });
      });
      if (costUsd >= costLimit(ctx)) await trip({ ...ctx.run, costUsd }, { kind: "cost", costUsd }, "the Run reached its cost limit");
    });
  }

  // Running time is checked on a timer; paused time never counts.
  engine.workers.push(async () => {
    await deps.jobs.work(QUEUES.runWatchdog, async () => {
      await checkRunningTime();
    });
    await deps.jobs.schedule(QUEUES.runWatchdog, "* * * * *");
  });

  async function checkRunningTime(now = new Date()): Promise<number> {
    const running = await deps.db.select().from(schema.runs).where(eq(schema.runs.state, "running"));
    let tripped = 0;
    for (const run of running) {
      const ctx = await engine.load(run.id);
      if (!ctx) continue;
      const used = run.runningMs + (run.runningSince ? now.getTime() - run.runningSince.getTime() : 0);
      const limit = effectiveLimit(await runningTimeLimitMs(deps, ctx), run.allowances, "time");
      if (used >= limit) {
        await engine.serial(run.id, () => trip(run, { kind: "time", usedMs: used }, "the Run reached its running-time limit"));
        tripped++;
      }
    }
    return tripped;
  }
  engine.checkRunningTime = checkRunningTime;

  deps.inbox.onAnswer("stop_rule", async (item: InboxRow, answer: Record<string, unknown>) => {
    const choice = answer.choice;
    if (choice !== "continue" && choice !== "give_up") throw new InboxError(400, "choose", "Choose Continue or Give up.");
    const rule = item.payload.rule as StopRule;
    await engine.serial(item.runId!, async () => {
      const [run] = await deps.db.select().from(schema.runs).where(eq(schema.runs.id, item.runId!));
      if (!run || run.state !== "paused") return;
      if (choice === "give_up") {
        await deps.db.transaction((tx) => deps.inbox.resolve(tx, item.id, "answered", { choice }).then(() => undefined));
        await engine.end(run, "failed", "stop-rule", "The Owner gave up at a Stop rule.");
        return;
      }
      await deps.db.transaction(async (tx) => {
        if (!(await deps.inbox.resolve(tx, item.id, "answered", { choice }))) return;
        const allowances = { ...run.allowances, [`${rule}Granted`]: (run.allowances[`${rule}Granted`] ?? 0) + 1 };
        await tx.update(schema.runs).set({ allowances }).where(eq(schema.runs.id, run.id));
        await appendRunEvent(tx, run.id, "stop_rule_continued", { rule });
        await engine.requeue(tx, run.id, null);
      });
    });
    deps.queue.kick();
  });

  deps.inbox.onAnswer("raise_budget", async (item: InboxRow, answer: Record<string, unknown>) => {
    const budget = Number(answer.budgetUsd);
    const current = Number(item.payload.budgetUsd);
    if (!Number.isFinite(budget) || budget <= current) throw new InboxError(400, "budget_too_small", `Set a budget above $${current}.`);
    await engine.serial(item.runId!, async () => {
      const [run] = await deps.db.select().from(schema.runs).where(eq(schema.runs.id, item.runId!));
      if (!run || run.state !== "paused") return;
      await deps.db.transaction(async (tx) => {
        if (!(await deps.inbox.resolve(tx, item.id, "answered", { budgetUsd: budget }))) return;
        await tx.update(schema.runs).set({ allowances: { ...run.allowances, costUsd: budget } }).where(eq(schema.runs.id, run.id));
        await appendRunEvent(tx, run.id, "budget_raised", { from: current, to: budget });
        await engine.requeue(tx, run.id, null);
      });
    });
    deps.queue.kick();
  });
}
