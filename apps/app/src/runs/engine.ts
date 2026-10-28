import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluateCondition, flattenSteps, loopDefinitionSchema, parseCondition, type FlatStep, type LoopDefinition } from "@one-loop/domain";
import { and, eq, lt, isNull, schema, sql } from "@one-loop/db";
import type { Owner, RunnerEvent, TurnEnded, TurnSpec } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { getSettings } from "../instance/settings.js";
import { QUEUES } from "../jobs.js";
import { redact } from "../redact.js";
import { workdirFor } from "../workspaces/builder.js";
import { secretEnv } from "../workspaces/scripts.js";
import { checkoutRunBranch, runNames, runOwner, runRepos, runStartSteps, startRunContainer } from "./container.js";
import { appendRunEvent } from "./events.js";
import { buildPrompt } from "./prompt.js";
import { feedbackFrom, runDeterministicProofs, type ProofOutcome } from "./proofs.js";

type RunRow = typeof schema.runs.$inferSelect;
type EndState = "done" | "failed" | "cancelled";

export const VOLUME_RETENTION_DAYS = 7;
const RUNNER_CONNECT_MS = 90_000;

/** A Run's static context, loaded once per operation. */
interface RunCtx {
  run: RunRow;
  def: LoopDefinition;
  steps: FlatStep[];
  ws: typeof schema.workspaces.$inferSelect;
  brief: typeof schema.briefs.$inferSelect;
}

/**
 * Drives Runs from Starting to an end state. Each Run's operations are serialised;
 * everything durable lives in Postgres, so a restart picks up from the Run's state.
 */
export class RunEngine {
  private readonly chains = new Map<string, Promise<void>>();

  constructor(private readonly deps: AppDeps) {}

  /** Wires the engine to the Run queue and the gateway. */
  attach(): void {
    this.deps.queue.onRunAdmitted((runId) => this.deps.jobs.send(QUEUES.runStart, { runId }).then(() => undefined));
    this.deps.gateway.onEvent((owner, event) => this.onRunnerEvent(owner, event));
  }

  async startWorkers(): Promise<void> {
    await this.deps.jobs.work<{ runId: string }>(QUEUES.runStart, ({ runId }) => this.start(runId), { parallel: 4 });
    await this.deps.jobs.work(QUEUES.runVolumeRetention, () => this.pruneVolumes().then(() => undefined));
    await this.deps.jobs.schedule(QUEUES.runVolumeRetention, "17 * * * *");
  }

  private serial(runId: string, fn: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(runId) ?? Promise.resolve()).then(fn).catch((e: unknown) => this.crash(runId, e));
    this.chains.set(runId, next);
    return next;
  }

  private async load(runId: string): Promise<RunCtx | null> {
    const [run] = await this.deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
    if (!run) return null;
    const [version] = await this.deps.db.select().from(schema.loopVersions).where(eq(schema.loopVersions.id, run.loopVersionId));
    const [ws] = await this.deps.db.select().from(schema.workspaces).where(eq(schema.workspaces.id, run.workspaceId));
    const [brief] = await this.deps.db.select().from(schema.briefs).where(eq(schema.briefs.id, run.briefId));
    const def = loopDefinitionSchema.parse(version!.definition);
    return { run, def, steps: flattenSteps(def), ws: ws!, brief: brief! };
  }

  private async setState(runId: string, patch: Partial<RunRow>, event: Record<string, unknown>): Promise<void> {
    await this.deps.db.transaction(async (tx) => {
      await tx.update(schema.runs).set(patch).where(eq(schema.runs.id, runId));
      await appendRunEvent(tx, runId, "state", event);
    });
  }

  /** Starting: container from the Snapshot, the Run's branch checked out, start steps run. */
  start(runId: string): Promise<void> {
    return this.serial(runId, async () => {
      const ctx = await this.load(runId);
      if (!ctx || ctx.run.state !== "starting") return;
      const { run, ws } = ctx;
      const [snap] = await this.deps.db.select().from(schema.snapshots).where(eq(schema.snapshots.id, run.snapshotId!));
      if (!snap) return this.end(run, "failed", "setup", "The Run's Snapshot is gone.");
      const repos = await runRepos(this.deps, ws.id);
      const { containerId, workdir } = await startRunContainer(this.deps, run, snap.imageTag, repos, ws);
      await this.deps.gateway.waitForRunner(runOwner(run.id), RUNNER_CONNECT_MS);
      if (!run.startedAt) {
        const checkout = await checkoutRunBranch(this.deps, run, repos);
        await this.log(run.id, "checkout", { ok: checkout.ok, logs: checkout.logs });
        if (!checkout.ok) return this.end(run, "failed", "setup", "Checking out the Run's branch failed.");
        const start = await runStartSteps(this.deps, ws, containerId, workdir);
        await this.log(run.id, "start_steps", { ok: start.ok, output: await this.scrub(ws.id, start.output) });
        if (!start.ok) return this.end(run, "failed", "setup", "The start steps failed.");
      }
      await this.setState(run.id, { state: "running", reason: null, runningSince: new Date(), startedAt: run.startedAt ?? new Date() }, { state: "running" });
      await this.advance(run.id);
    });
  }

  private async log(runId: string, kind: string, payload: unknown): Promise<void> {
    await this.deps.db.transaction((tx) => appendRunEvent(tx, runId, kind, payload).then(() => undefined));
  }

  private async scrub(workspaceId: string, text: string): Promise<string> {
    const secrets = [...(await this.deps.secrets.revealAll("setup_secret", workspaceId)), ...(await this.deps.secrets.revealAll("run_secret", workspaceId))];
    return redact(text, secrets.map((s) => s.value));
  }

  /** Moves to the next step that isn't skipped, or ends the Run Done. */
  private async advance(runId: string): Promise<void> {
    const ctx = await this.load(runId);
    if (!ctx || ctx.run.state !== "running") return;
    let index = ctx.run.stepIndex;
    while (index < ctx.steps.length) {
      const { step } = ctx.steps[index]!;
      if (!step.skipIf || !evaluateCondition(parseCondition(step.skipIf), { inputs: ctx.run.inputs, outputs: ctx.run.outputs })) break;
      await this.log(runId, "step_skipped", { stepId: step.id, condition: step.skipIf });
      index++;
    }
    if (index !== ctx.run.stepIndex) await this.deps.db.update(schema.runs).set({ stepIndex: index }).where(eq(schema.runs.id, runId));
    if (index >= ctx.steps.length) return this.end(ctx.run, "done", null, null);
    await this.startPass({ ...ctx, run: { ...ctx.run, stepIndex: index } }, null);
  }

  private async startPass(ctx: RunCtx, feedback: string | null): Promise<void> {
    const { run, def } = ctx;
    const flat = ctx.steps[run.stepIndex]!;
    const { step, repeat } = flat;
    const settings = await getSettings(this.deps.db);
    const [{ n } = { n: 0 }] = await this.deps.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.passes)
      .where(and(eq(schema.passes.runId, run.id), eq(schema.passes.stepId, step.id)));
    const [pass] = await this.deps.db.transaction(async (tx) => {
      const rows = await tx.insert(schema.passes).values({ runId: run.id, stepId: step.id, repeatKey: repeat ? `repeat:${repeat.until}` : null, number: n + 1, feedback }).returning();
      await appendRunEvent(tx, run.id, "step_started", { stepId: step.id, pass: n + 1, passId: rows[0]!.id });
      return rows;
    });
    const repos = await runRepos(this.deps, ctx.ws.id);
    const turn: TurnSpec = {
      turnId: pass!.id,
      sessionKey: repeat ? `repeat:${repeat.until}` : `step:${step.id}`,
      resumeSessionId: await this.sessionFor(run.id, repeat ? `repeat:${repeat.until}` : null),
      harness: (repeat?.harness ?? step.harness ?? def.harness ?? settings.defaultHarness) as string,
      model: repeat?.model ?? step.model ?? def.model ?? settings.defaultModel,
      cwd: workdirFor(repos.map((r) => r.dir)),
      text: buildPrompt(step, { requestText: ctx.brief.requestText, decisions: ctx.brief.decisions, inputs: run.inputs, outputs: run.outputs, feedback }),
      outputFields: step.output,
      gated: step.gated as Array<Record<string, unknown>>,
      askMember: step.askMember ?? def.askMember,
      tools: step.tools,
      webAccess: step.webAccess && settings.webToolsEnabled,
      maxBudgetUsd: def.stopRules.maxCostUsd,
    };
    await this.deps.gateway.control(runOwner(run.id), { op: "prompt", turn: turn as Record<string, unknown> });
  }

  /** The Harness session a repeating run already has, so every Pass shares it (ADR 0005). */
  private async sessionFor(runId: string, repeatKey: string | null): Promise<string | null> {
    if (!repeatKey) return null;
    const [p] = await this.deps.db
      .select({ sessionId: schema.passes.sessionId })
      .from(schema.passes)
      .where(and(eq(schema.passes.runId, runId), eq(schema.passes.repeatKey, repeatKey)))
      .orderBy(sql`${schema.passes.startedAt} desc`)
      .limit(1);
    return p?.sessionId ?? null;
  }

  private onRunnerEvent(owner: Owner, event: RunnerEvent): void {
    if (owner.kind !== "run") return;
    if (event.kind === "turn_ended") void this.serial(owner.id, () => this.onTurnEnded(owner.id, event.payload as TurnEnded));
  }

  private async onTurnEnded(runId: string, t: TurnEnded): Promise<void> {
    const ctx = await this.load(runId);
    if (!ctx || ctx.run.state !== "running") return;
    const [pass] = await this.deps.db.select().from(schema.passes).where(eq(schema.passes.id, t.turnId));
    if (!pass || pass.state !== "running") return;
    await this.deps.db.update(schema.passes).set({ sessionId: t.sessionId, output: t.output, turnId: t.turnId }).where(eq(schema.passes.id, pass.id));
    if (t.stopReason === "error" || t.error) return this.finishPass(ctx, pass.id, false, [], `The Harness failed: ${t.error ?? "unknown error"}`, "error");
    if (t.stopReason === "cancelled") return;

    const { step } = ctx.steps[ctx.run.stepIndex]!;
    const runSecrets = await this.deps.secrets.revealAll("run_secret", ctx.ws.id);
    const repos = await runRepos(this.deps, ctx.ws.id);
    const results = await runDeterministicProofs(step, {
      launcher: this.deps.launcher,
      containerId: ctx.run.containerId!,
      workdir: workdirFor(repos.map((r) => r.dir)),
      checkCommand: ctx.ws.checkCommand,
      runSecretEnv: secretEnv(runSecrets),
      runSecretNames: runSecrets.map((s) => s.name),
      turn: { output: t.output, outputError: t.outputError },
    });
    const ok = results.every((r) => r.ok);
    await this.finishPass(ctx, pass.id, ok, results, ok ? null : feedbackFrom(results), "proof", t.output);
  }

  private async finishPass(ctx: RunCtx, passId: string, ok: boolean, results: ProofOutcome[], feedback: string | null, failReason: "proof" | "error", output?: Record<string, unknown> | null): Promise<void> {
    const { step } = ctx.steps[ctx.run.stepIndex]!;
    const scrubbed = await Promise.all(results.map(async (r) => ({ ...r, output: await this.scrub(ctx.ws.id, r.output) })));
    await this.deps.db.transaction(async (tx) => {
      for (const r of scrubbed) await tx.insert(schema.proofResults).values({ passId, kind: r.kind, ok: r.ok, output: r.output.slice(-50_000), reasons: r.reasons });
      await tx.update(schema.passes).set({ state: ok ? "passed" : "failed", endedAt: new Date() }).where(eq(schema.passes.id, passId));
      if (ok) {
        const outputs = { ...ctx.run.outputs, ...(output ? { [step.id]: output } : {}) };
        await tx.update(schema.runs).set({ outputs, stepIndex: ctx.run.stepIndex + 1 }).where(eq(schema.runs.id, ctx.run.id));
      }
      await appendRunEvent(tx, ctx.run.id, "step_ended", { stepId: step.id, passId, ok, proofs: scrubbed.map((r) => ({ kind: r.kind, ok: r.ok, reasons: r.reasons })) });
    });
    if (ok) return this.advance(ctx.run.id);
    return this.end(ctx.run, "failed", failReason, feedback);
  }

  /** Ends a Run: state, reservation and tokens in one go, then the container is removed and its logs kept. */
  async end(run: RunRow, state: EndState, reason: string | null, message: string | null): Promise<void> {
    const now = new Date();
    const runningMs = run.runningMs + (run.runningSince ? now.getTime() - run.runningSince.getTime() : 0);
    await this.deps.db.transaction(async (tx) => {
      await tx.update(schema.runs).set({ state, reason, errorMessage: message, endedAt: now, runningSince: null, runningMs }).where(eq(schema.runs.id, run.id));
      await appendRunEvent(tx, run.id, "state", { state, reason, message });
      await this.deps.queue.release("run", run.id, tx);
    });
    await this.deps.tokens.revoke(runOwner(run.id), "all", `Run ${state}`);
    await this.teardown(run.id);
  }

  /** Removes the Run's container and network, keeping its logs on the data volume and its volumes for retention. */
  async teardown(runId: string): Promise<void> {
    const containers = await this.deps.launcher.list(runOwner(runId)).catch(() => []);
    for (const c of containers) {
      const removed = await this.deps.launcher.remove(c.id).catch(() => null);
      if (removed) {
        const dir = join(this.deps.config.dataDir, "runs", runId);
        try {
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, `${c.role}-${c.id.slice(0, 12)}.log`), removed.logs);
        } catch {
          // the data volume is best effort for container logs
        }
        if (removed.oomKilled) await this.log(runId, "oom_killed", { role: c.role });
      }
    }
    await this.deps.launcher.removeNetwork(runNames(runId).network).catch(() => undefined);
  }

  /** Anything unexpected ends the Run Failed, reason error. */
  private async crash(runId: string, error: unknown): Promise<void> {
    console.error(`run ${runId} failed`, error);
    const [run] = await this.deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
    if (!run || ["done", "failed", "cancelled"].includes(run.state)) return;
    await this.end(run, "failed", "error", (error as Error).message).catch((e: unknown) => console.error("ending a crashed run failed", e));
  }

  /** Deletes ended Runs' volumes after the retention period. */
  async pruneVolumes(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - VOLUME_RETENTION_DAYS * 86_400_000);
    const rows = await this.deps.db
      .select({ id: schema.runs.id })
      .from(schema.runs)
      .where(and(isNull(schema.runs.volumesDeletedAt), lt(schema.runs.endedAt, cutoff)));
    for (const { id } of rows) {
      const n = runNames(id);
      for (const v of [n.checkout, n.home, n.runner]) await this.deps.launcher.removeVolume(v).catch(() => undefined);
      await this.deps.db.update(schema.runs).set({ volumesDeletedAt: now }).where(eq(schema.runs.id, id));
    }
    return rows.length;
  }
}
