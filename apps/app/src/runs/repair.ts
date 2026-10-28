import { eq, schema } from "@one-loop/db";
import { stepSchema, type Step } from "@one-loop/domain";
import type { TurnEnded } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { workdirFor } from "../workspaces/builder.js";
import { runRepos, runStartSteps } from "./container.js";
import { appendRunEvent } from "./events.js";
import type { PassRow, RunCtx, RunEngine } from "./engine.js";

/** The Pass of the one Setup repair turn, shown as its own row before step one. */
export const SETUP_REPAIR = "__setup_repair";
const LOG_TAIL = 12_000;

/** The repair turn as a step: step one's Harness, model and tools rule, no Gated actions, a summary out. */
export function repairStep(ctx: RunCtx): Step {
  const first = ctx.steps[0]?.step;
  // Parsed under a valid id for its defaults; the reserved id can't collide with a Loop's step.
  const step = stepSchema.parse({
    id: "setup-repair",
    title: "Setup repair",
    prompt: "Repair the setup.",
    harness: first?.harness,
    model: first?.model,
    tools: first?.tools,
    output: { summary: "string" },
  });
  return { ...step, id: SETUP_REPAIR };
}

export function repairPrompt(startLog: string): string {
  const tail = startLog.length > LOG_TAIL ? `…${startLog.slice(-LOG_TAIL)}` : startLog;
  return [
    "# Setup repair",
    "The Workspace's start steps failed in this checkout, so the Run can't begin yet. Fix whatever in the checkout makes them fail (stale dependencies, drifted config, a broken script), and nothing else: don't start the Run's actual work.",
    "When you're done, call submit_output with a short summary of what you changed. one-loop then runs the start steps again; if they still fail, the Run ends.",
    `# Start steps log\n\`\`\`\n${tail}\n\`\`\``,
  ].join("\n\n");
}

/**
 * One Setup repair turn when start steps fail (ADR 0010): its own session, Proof that
 * the start steps now pass, its edits kept and summarised into step one's prompt.
 */
export function registerSetupRepair(deps: AppDeps, engine: RunEngine): void {
  engine.turnEndListeners.push(async (ctx: RunCtx, pass: PassRow, t: TurnEnded) => {
    if (pass.stepId !== SETUP_REPAIR) return "continue";
    if (t.stopReason === "cancelled") return "handled";
    const fail = async (message: string) => {
      await deps.db.update(schema.passes).set({ state: "failed", endedAt: new Date() }).where(eq(schema.passes.id, pass.id));
      await engine.end(ctx.run, "failed", "setup", message);
    };
    if (t.error || t.stopReason === "error") return fail(`The Setup repair turn failed: ${t.error ?? "the Harness stopped"}.`).then(() => "handled" as const);
    const repos = await runRepos(deps, ctx.ws.id);
    const start = await runStartSteps(deps, ctx.ws, ctx.run.containerId!, workdirFor(repos.map((r) => r.dir)));
    await engine.log(ctx.run.id, "start_steps", { ok: start.ok, output: await engine.scrub(ctx.ws.id, start.output), afterRepair: true });
    await deps.db.insert(schema.proofResults).values({ passId: pass.id, kind: "command", ok: start.ok, output: start.output.slice(-LOG_TAIL), reasons: start.ok ? [] : ["The start steps still fail."] });
    if (!start.ok) {
      await fail("The start steps still fail after the Setup repair turn.");
      return "handled";
    }
    const summary = typeof t.output?.summary === "string" && t.output.summary.trim() ? t.output.summary.trim() : "The Setup repair turn fixed the start steps.";
    await deps.db.transaction(async (tx) => {
      await tx.update(schema.passes).set({ state: "passed", endedAt: new Date() }).where(eq(schema.passes.id, pass.id));
      // Step one's prompt carries the summary (buildPrompt's setupSummary).
      await tx.update(schema.runs).set({ outputs: { ...ctx.run.outputs, __setup_repair: { summary } } }).where(eq(schema.runs.id, ctx.run.id));
      await appendRunEvent(tx, ctx.run.id, "step_ended", { stepId: SETUP_REPAIR, passId: pass.id, ok: true });
    });
    await engine.advance(ctx.run.id);
    return "handled";
  });
}

/** Opens the repair Pass and sends its turn; the listener above takes it from there. */
export async function startSetupRepair(deps: AppDeps, engine: RunEngine, ctx: RunCtx, startLog: string): Promise<void> {
  const [pass] = await deps.db.transaction(async (tx) => {
    const rows = await tx.insert(schema.passes).values({ runId: ctx.run.id, stepId: SETUP_REPAIR, number: 1 }).returning();
    await appendRunEvent(tx, ctx.run.id, "step_started", { stepId: SETUP_REPAIR, pass: 1, passId: rows[0]!.id });
    return rows;
  });
  await engine.runTurn(ctx, pass!, repairPrompt(await engine.scrub(ctx.ws.id, startLog)), null);
}
