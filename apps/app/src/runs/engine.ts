import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluateCondition, flattenSteps, loopDefinitionSchema, parseCondition, type FlatStep, type LoopDefinition, type Step } from "@one-loop/domain";
import { and, asc, eq, inArray, isNull, lte, schema, sql } from "@one-loop/db";
import type { Owner, RunnerEvent, TurnEnded, TurnSpec } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { InboxError, type InboxRow, type NeedsYouKind } from "../inbox/service.js";
import { getSettings } from "../instance/settings.js";
import { QUEUES } from "../jobs.js";
import { redact, redactDeep } from "../redact.js";
import { workdirFor } from "../workspaces/builder.js";
import { secretEnv } from "../workspaces/scripts.js";
import { checkoutRunBranch, runNames, runOwner, runRepos, runStartSteps, ServicesUnhealthyError, startRunContainer, type StartedContainer } from "./container.js";
import { nativeBudgetUsd } from "../proxy/cost-meter.js";
import { appendRunEvent, type Tx } from "./events.js";
import { IssueError, snapshotIssues } from "./issues.js";
import { repairStep, SETUP_REPAIR, startSetupRepair } from "./repair.js";
import { releasePorts } from "./ports.js";
import { buildPrompt } from "./prompt.js";
import { feedbackFrom, runDeterministicProofs, type ProofOutcome } from "./proofs.js";

export type RunRow = typeof schema.runs.$inferSelect;
export type PassRow = typeof schema.passes.$inferSelect;

/** A turn that isn't the step's own: a Judge's, in a fresh read-only session of its own. */
export interface SideTurn {
  step: Step;
  sessionKey: string;
  model: string | null;
}

/** A step's web access: fixed, or following a yes/no input; the Instance switch still applies. */
export function webAccessFor(step: Pick<Step, "webAccess">, inputs: Record<string, unknown>): boolean {
  if (typeof step.webAccess === "boolean") return step.webAccess;
  return ["yes", "true", "on"].includes(String(inputs[step.webAccess.slice("inputs.".length)] ?? "").toLowerCase());
}

/** Side sessions' keys start with this; their turns never change the Pass's session or output. */
export const SIDE_SESSION = "judge:";
export const isSideSession = (key: string | undefined) => Boolean(key?.startsWith(SIDE_SESSION));
type EndState = "done" | "failed" | "cancelled";

export const VOLUME_RETENTION_DAYS = 7;
const RUNNER_CONNECT_MS = 90_000;

/** A Run's static context, loaded once per operation. */
export interface RunCtx {
  run: RunRow;
  def: LoopDefinition;
  steps: FlatStep[];
  ws: typeof schema.workspaces.$inferSelect;
  brief: typeof schema.briefs.$inferSelect;
}

/** What a paused Run does once it is admitted again. */
export type ResumeAction =
  | { kind: "continue"; passId: string; text: string }
  | { kind: "evaluate"; passId: string }
  | { kind: "rejected"; passId: string; feedback: string }
  | { kind: "retry"; feedback: string | null }
  | { kind: "advance" };

/** Hooks later slices add to a Pass: what happens once its deterministic Proofs pass. */
export type AfterProofs = (ctx: RunCtx, pass: PassRow, turn: TurnEnded) => Promise<"handled" | "continue">;

const FYI_KIND = { done: "run_done", failed: "run_failed", cancelled: "run_cancelled" } as const;

/**
 * Drives Runs from Starting to an end state. Each Run's operations are serialised;
 * everything durable lives in Postgres, so a restart picks up from the Run's state.
 * A pause always ends the turn, stops the container and releases the reservation;
 * a resume goes back through admission and continues from the Run's resume action.
 */
export class RunEngine {
  private readonly chains = new Map<string, Promise<void>>();
  /** Hooks once a Pass's deterministic Proofs pass: approval, Judge, Gated actions. */
  readonly afterProofs: AfterProofs[] = [];
  /** Slices that need a say when a turn ends (Stop rules, interrupts). */
  readonly turnEndListeners: Array<(ctx: RunCtx, pass: PassRow, t: TurnEnded) => Promise<"handled" | "continue">> = [];
  /** A Run is running again with its container up: join an Environment's network, start a hold clock. */
  readonly startedListeners: Array<(ctx: RunCtx) => Promise<void>> = [];
  /** A Run has ended, any way: release what it held. */
  readonly endListeners: Array<(run: RunRow) => Promise<void>> = [];
  /** Asked before each turn is sent; one that handles it (pause-all) keeps the turn for later. */
  readonly beforeTurnListeners: Array<(ctx: RunCtx, pass: PassRow, prompt: string, resumeSessionId: string | null, side?: SideTurn) => Promise<"handled" | "continue">> = [];
  /** Stop rules decide what a failed Pass leads to. */
  readonly failureListeners: Array<(ctx: RunCtx, pass: PassRow, feedback: string, reason: "proof" | "error") => Promise<"handled" | "continue">> = [];
  /** Once a Pass has passed, before the Run moves on: performing Gated actions. "handled" stops the Run moving on. */
  readonly onPassed: Array<(ctx: RunCtx, pass: PassRow) => Promise<"handled" | "continue">> = [];
  /** Extra job workers slices start with the engine's. */
  readonly workers: Array<() => Promise<void>> = [];
  /** Stop rules' running-time check, exposed for tests. */
  checkRunningTime: (now?: Date) => Promise<number> = async () => 0;
  /** Every runner event of a Run, for slices that track usage or Proposals. */
  readonly eventListeners: Array<(runId: string, event: RunnerEvent) => Promise<void> | void> = [];

  constructor(private readonly deps: AppDeps) {}

  /** Wires the engine to the Run queue, the gateway and the Inbox. */
  attach(): void {
    this.deps.queue.onRunAdmitted((runId) => this.deps.jobs.send(QUEUES.runStart, { runId }).then(() => undefined));
    this.deps.gateway.onEvent((owner, event) => this.onRunnerEvent(owner, event));
    this.deps.inbox.onAnswer("answer", (item, answer) => this.onAnswered(item, answer));
    // An upgrade goes one release at a time: a runner older than that can't carry on.
    this.deps.gateway.onRefused((owner, reason) => {
      if (owner.kind === "run") void this.failTooOld(owner.id, reason).catch((e: unknown) => console.error(`failing run ${owner.id} failed`, e));
    });
  }

  private async failTooOld(runId: string, reason: string): Promise<void> {
    await this.serial(runId, async () => {
      const [run] = await this.deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
      if (!run || !["starting", "running"].includes(run.state)) return;
      await this.end(run, "failed", "runner_too_old", `The Run's runner is ${reason}. Retry raises a new Run on this release's runner.`);
    });
  }

  async startWorkers(): Promise<void> {
    await this.deps.jobs.work<{ runId: string }>(QUEUES.runStart, ({ runId }) => this.start(runId), { parallel: 4 });
    await this.deps.jobs.work(QUEUES.runVolumeRetention, async () => {
      await this.pruneVolumes(new Date(), (await getSettings(this.deps.db)).runVolumeDays);
    });
    await this.deps.jobs.schedule(QUEUES.runVolumeRetention, "17 * * * *");
    await this.deps.jobs.work(QUEUES.inboxExpiry, () => this.expireItems().then(() => undefined));
    await this.deps.jobs.schedule(QUEUES.inboxExpiry, "*/10 * * * *");
    for (const w of this.workers) await w();
  }

  serial(runId: string, fn: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(runId) ?? Promise.resolve()).then(fn).catch((e: unknown) => this.crash(runId, e));
    this.chains.set(runId, next);
    return next;
  }

  async load(runId: string): Promise<RunCtx | null> {
    const [run] = await this.deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
    if (!run) return null;
    const [version] = await this.deps.db.select().from(schema.loopVersions).where(eq(schema.loopVersions.id, run.loopVersionId));
    const [ws] = await this.deps.db.select().from(schema.workspaces).where(eq(schema.workspaces.id, run.workspaceId));
    const [brief] = await this.deps.db.select().from(schema.briefs).where(eq(schema.briefs.id, run.briefId));
    const def = loopDefinitionSchema.parse(version!.definition);
    return { run, def, steps: flattenSteps(def), ws: ws!, brief: brief! };
  }

  /** Writes one of one-loop's own events, scrubbed of every secret the Run's Workspace has. */
  async log(runId: string, kind: string, payload: unknown): Promise<void> {
    const scrubbed = redactDeep(payload, await this.deps.runSecrets.values(runId));
    await this.deps.db.transaction((tx) => appendRunEvent(tx, runId, kind, scrubbed).then(() => undefined));
  }

  async scrub(workspaceId: string, text: string): Promise<string> {
    const secrets = [...(await this.deps.secrets.revealAll("setup_secret", workspaceId)), ...(await this.deps.secrets.revealAll("run_secret", workspaceId))];
    return redact(text, secrets.map((s) => s.value));
  }

  /** Starting: container from the Snapshot; on a first start the branch is checked out and start steps run. */
  start(runId: string): Promise<void> {
    return this.serial(runId, async () => {
      const ctx = await this.load(runId);
      if (!ctx || ctx.run.state !== "starting") return;
      const { run, ws } = ctx;
      const [snap] = await this.deps.db.select().from(schema.snapshots).where(eq(schema.snapshots.id, run.snapshotId!));
      if (!snap) return this.end(run, "failed", "setup", "The Run's Snapshot is gone.");
      if (!run.startedAt) {
        try {
          const issues = await snapshotIssues(this.deps, run, ctx.def);
          if (Object.keys(issues).length) await this.log(run.id, "issues_fetched", { issues: Object.values(issues).map((i) => ({ url: i.url, title: i.title, comments: i.comments.length })) });
        } catch (error) {
          if (!(error instanceof IssueError)) throw error;
          return this.end(run, "failed", "setup", error.message);
        }
      }
      const repos = await runRepos(this.deps, ws.id);
      let started: StartedContainer;
      try {
        started = await startRunContainer(this.deps, run, snap.imageTag, repos, ws);
      } catch (error) {
        if (!(error instanceof ServicesUnhealthyError)) throw error;
        await this.log(run.id, "services", { ok: false, logs: error.message });
        return this.end(run, "failed", "setup", "A Service never became healthy.");
      }
      const { containerId, workdir } = started;
      if (!(await this.stillStarting(run.id))) return this.teardown(run.id);
      if (started.servicesLog) await this.log(run.id, "services", { ok: true, logs: started.servicesLog });
      await this.deps.gateway.waitForRunner(runOwner(run.id), RUNNER_CONNECT_MS);
      let repairLog: string | null = null;
      if (!run.startedAt) {
        const checkout = await checkoutRunBranch(this.deps, run, repos);
        await this.log(run.id, "checkout", { ok: checkout.ok, logs: checkout.logs });
        if (!checkout.ok) return this.end(run, "failed", "setup", "Checking out the Run's branch failed.");
        const start = await runStartSteps(this.deps, ws, containerId, workdir);
        await this.log(run.id, "start_steps", { ok: start.ok, output: await this.scrub(ws.id, start.output) });
        // Failed start steps get one Setup repair turn once the Run is running (ADR 0010).
        if (!start.ok) repairLog = start.output;
      }
      // A Cancel while Starting ends the Run outside this chain; whatever was started since goes too.
      const nowRunning = await this.deps.db.transaction(async (tx) => {
        const moved = await tx
          .update(schema.runs)
          .set({ state: "running", reason: null, runningSince: new Date(), startedAt: run.startedAt ?? new Date(), resume: null })
          .where(and(eq(schema.runs.id, run.id), eq(schema.runs.state, "starting")))
          .returning({ id: schema.runs.id });
        if (moved.length) await appendRunEvent(tx, run.id, "state", { state: "running", resumed: Boolean(run.startedAt) });
        return moved.length > 0;
      });
      if (!nowRunning) return this.teardown(run.id);
      const fresh = (await this.load(run.id))!;
      for (const l of this.startedListeners) await l(fresh);
      if (repairLog !== null) return startSetupRepair(this.deps, this, fresh, repairLog);
      const resume = run.resume as ResumeAction | null;
      if (!resume || resume.kind === "advance") return this.advance(run.id);
      if (resume.kind === "retry") return this.startPass(fresh, resume.feedback);
      const [pass] = await this.deps.db.select().from(schema.passes).where(eq(schema.passes.id, resume.passId));
      if (!pass) return this.advance(run.id);
      if (resume.kind === "continue") return this.runTurn(fresh, pass, resume.text, pass.sessionId);
      if (resume.kind === "rejected") return this.failPass(fresh, pass, [], resume.feedback, "proof");
      return this.continueEvaluation(fresh, pass);
    });
  }

  private async stillStarting(runId: string): Promise<boolean> {
    const [row] = await this.deps.db.select({ state: schema.runs.state }).from(schema.runs).where(eq(schema.runs.id, runId));
    return row?.state === "starting";
  }

  /** Moves to the next step that isn't skipped, or ends the Run Done. */
  async advance(runId: string): Promise<void> {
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

  /** A new Pass of the current step, with the last failed Proof's feedback if any. */
  async startPass(ctx: RunCtx, feedback: string | null): Promise<void> {
    const { run } = ctx;
    const { step, repeat } = ctx.steps[run.stepIndex]!;
    const [{ n } = { n: 0 }] = await this.deps.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.passes)
      .where(and(eq(schema.passes.runId, run.id), eq(schema.passes.stepId, step.id)));
    const repeatKey = repeat ? `repeat:${repeat.until}` : null;
    const [pass] = await this.deps.db.transaction(async (tx) => {
      const rows = await tx.insert(schema.passes).values({ runId: run.id, stepId: step.id, repeatKey, number: n + 1, feedback }).returning();
      await appendRunEvent(tx, run.id, "step_started", { stepId: step.id, pass: n + 1, passId: rows[0]!.id });
      return rows;
    });
    const text = buildPrompt(step, { requestText: ctx.brief.requestText, decisions: ctx.brief.decisions, inputs: run.inputs, outputs: run.outputs, issues: run.issues, feedback, setupSummary: (run.outputs.__setup_repair as { summary?: string } | undefined)?.summary ?? null });
    await this.runTurn(ctx, pass!, text, await this.sessionFor(run.id, repeatKey));
  }

  /** Sends one prompt turn of a Pass to the runner. A Pass may take several turns (an answer continues it). */
  async runTurn(ctx: RunCtx, pass: PassRow, prompt: string, resumeSessionId: string | null, side?: SideTurn): Promise<void> {
    for (const l of this.beforeTurnListeners) if ((await l(ctx, pass, prompt, resumeSessionId, side)) === "handled") return;
    let text = prompt;
    const { run, def } = ctx;
    const { step, repeat } = side ? { step: side.step, repeat: undefined } : pass.stepId === SETUP_REPAIR ? { step: repairStep(ctx), repeat: undefined } : ctx.steps[run.stepIndex]!;
    const settings = await getSettings(this.deps.db);
    const repos = await runRepos(this.deps, ctx.ws.id);
    const turnNo = pass.turnId ? Number(pass.turnId.split(".")[1] ?? 0) + 1 : 1;
    const turnId = `${pass.id}.${turnNo}`;
    // Waiting Steering notes go to this turn, in order, exactly as written; never to a Judge.
    const notes = await this.deps.db.transaction(async (tx) => {
      if (side) {
        await tx.update(schema.passes).set({ turnId }).where(eq(schema.passes.id, pass.id));
        return [];
      }
      await tx.update(schema.passes).set({ turnId }).where(eq(schema.passes.id, pass.id));
      const waiting = await tx
        .update(schema.steeringNotes)
        .set({ deliveredAt: new Date(), turnId })
        .where(and(eq(schema.steeringNotes.runId, run.id), isNull(schema.steeringNotes.deliveredAt)))
        .returning();
      waiting.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
      if (waiting.length) await appendRunEvent(tx, run.id, "steering_delivered", { turnId, passId: pass.id, notes: waiting.map((n) => ({ id: n.id, text: n.text })) });
      return waiting;
    });
    if (notes.length) text = `${text}\n\n# Steering notes from the Run's Owner\n${notes.map((n) => n.text).join("\n\n")}`;
    const model = side?.model ?? repeat?.model ?? step.model ?? def.model ?? settings.defaultModel;
    const turn: TurnSpec = {
      turnId,
      sessionKey: side?.sessionKey ?? (repeat ? `repeat:${repeat.until}` : `step:${step.id}:${pass.number}`),
      resumeSessionId,
      harness: (repeat?.harness ?? step.harness ?? def.harness ?? settings.defaultHarness) as string,
      model,
      cwd: workdirFor(repos.map((r) => r.dir)),
      text,
      outputFields: step.output,
      gated: step.gated as Array<Record<string, unknown>>,
      askMember: step.askMember ?? def.askMember,
      tools: side ? { ...step.tools, readOnly: true } : step.tools,
      webAccess: webAccessFor(step, run.inputs) && settings.webToolsEnabled,
      // The Owner may have raised the budget at a Stop rule; Claude Code's own backstop follows it.
      maxBudgetUsd: nativeBudgetUsd(model, ctx.run.allowances.costUsd ?? def.stopRules.maxCostUsd),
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
    for (const l of this.eventListeners) void l(owner.id, event);
  }

  private async onTurnEnded(runId: string, t: TurnEnded): Promise<void> {
    const ctx = await this.load(runId);
    if (!ctx || ctx.run.state !== "running") return;
    const passId = t.turnId.split(".")[0]!;
    const [pass] = await this.deps.db.select().from(schema.passes).where(eq(schema.passes.id, passId));
    if (!pass || pass.state !== "running" || pass.turnId !== t.turnId) return;
    // A side turn (a Judge) has its own session and output; the Pass keeps the step's.
    const own = !isSideSession(t.sessionKey);
    if (own) await this.deps.db.update(schema.passes).set({ sessionId: t.sessionId ?? pass.sessionId, output: t.output ?? pass.output }).where(eq(schema.passes.id, pass.id));
    const fresh = own ? { ...pass, sessionId: t.sessionId ?? pass.sessionId, output: t.output ?? pass.output } : pass;
    for (const l of this.turnEndListeners) if ((await l(ctx, fresh, t)) === "handled") return;
    if (t.stopReason === "error" || t.error) return this.failPass(ctx, fresh, [], `The Harness failed: ${t.error ?? "unknown error"}`, "error");
    if (t.stopReason === "cancelled") return;
    if (t.question) {
      return this.pause(ctx.run, "inbox", { kind: "answer", payload: { question: t.question.question, suggestions: t.question.suggestions, passId: pass.id, stepId: pass.stepId } }, { kind: "continue", passId: pass.id, text: "" });
    }
    await this.evaluate(ctx, fresh, t);
  }

  /** Command then schema Proofs; then later slices (approval, Judge, Gated actions) via afterProofs. */
  async evaluate(ctx: RunCtx, pass: PassRow, t: TurnEnded): Promise<void> {
    const { step } = ctx.steps[ctx.run.stepIndex]!;
    await this.recordProposals(ctx, pass, t);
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
    await this.recordProofs(ctx, pass.id, results);
    if (!results.every((r) => r.ok)) return this.failPass(ctx, pass, results, feedbackFrom(results), "proof");
    for (const hook of this.afterProofs) if ((await hook(ctx, pass, t)) === "handled") return;
    await this.passPass(ctx, pass, t.output);
  }

  /** After a pause for approval, or a Judge's pass, the pending Proofs are re-checked by the hooks. */
  async continueEvaluation(ctx: RunCtx, pass: PassRow): Promise<void> {
    const t: TurnEnded = { turnId: pass.turnId ?? "", sessionKey: "", sessionId: pass.sessionId, stopReason: "end_turn", error: null, output: pass.output, outputError: null, nudged: false, proposals: [], question: null, costUsd: null };
    for (const hook of this.afterProofs) if ((await hook(ctx, pass, t)) === "handled") return;
    await this.passPass(ctx, pass, pass.output);
  }

  /** Proposals the turn made, each against the Gated action the step declared for it. */
  private async recordProposals(ctx: RunCtx, pass: PassRow, t: TurnEnded): Promise<void> {
    if (!t.proposals.length) return;
    const { step } = ctx.steps[ctx.run.stepIndex]!;
    await this.deps.db.transaction(async (tx) => {
      for (const p of t.proposals) {
        const declared = step.gated.find((g) => g.action === p.action);
        if (!declared) continue;
        const [row] = await tx.insert(schema.proposals).values({ runId: ctx.run.id, passId: pass.id, action: p.action, args: p.args, declaration: declared as unknown as Record<string, unknown>, needsYes: declared.ask }).returning();
        await appendRunEvent(tx, ctx.run.id, "proposal_recorded", { passId: pass.id, proposalId: row!.id, action: p.action, args: p.args, needsYes: declared.ask });
      }
    });
  }

  async recordProofs(ctx: RunCtx, passId: string, results: ProofOutcome[]): Promise<void> {
    if (!results.length) return;
    const scrubbed = await Promise.all(results.map(async (r) => ({ ...r, output: await this.scrub(ctx.ws.id, r.output) })));
    await this.deps.db.transaction(async (tx) => {
      for (const r of scrubbed) await tx.insert(schema.proofResults).values({ passId, kind: r.kind, ok: r.ok, output: r.output.slice(-50_000), reasons: r.reasons });
    });
  }

  /** The step's Proof passed: store its output by name and move on. */
  async passPass(ctx: RunCtx, pass: PassRow, output: Record<string, unknown> | null): Promise<void> {
    const { step } = ctx.steps[ctx.run.stepIndex]!;
    await this.deps.db.transaction(async (tx) => {
      await tx.update(schema.passes).set({ state: "passed", endedAt: new Date() }).where(eq(schema.passes.id, pass.id));
      const outputs = { ...ctx.run.outputs, ...(output ? { [step.id]: output } : {}) };
      await tx.update(schema.runs).set({ outputs, stepIndex: ctx.run.stepIndex + 1 }).where(eq(schema.runs.id, ctx.run.id));
      await appendRunEvent(tx, ctx.run.id, "step_ended", { stepId: step.id, passId: pass.id, ok: true });
    });
    const passed = (await this.load(ctx.run.id))!;
    for (const hook of this.onPassed) if ((await hook(passed, pass)) === "handled") return;
    await this.advance(ctx.run.id);
  }

  /** A failed Proof. Stop rules decide whether another Pass runs; without them the Run fails. */
  async failPass(ctx: RunCtx, pass: PassRow, results: ProofOutcome[], feedback: string, reason: "proof" | "error"): Promise<void> {
    const { step } = ctx.steps[ctx.run.stepIndex]!;
    await this.deps.db.transaction(async (tx) => {
      await tx.update(schema.passes).set({ state: "failed", endedAt: new Date() }).where(eq(schema.passes.id, pass.id));
      // A failed step's Proposals are dropped (ADR 0002).
      await tx.update(schema.proposals).set({ state: "dropped", decidedAt: new Date() }).where(and(eq(schema.proposals.passId, pass.id), inArray(schema.proposals.state, ["recorded", "approved"])));
      await appendRunEvent(tx, ctx.run.id, "step_ended", { stepId: step.id, passId: pass.id, ok: false, reason, proofs: results.map((r) => ({ kind: r.kind, ok: r.ok, reasons: r.reasons })) });
    });
    for (const l of this.failureListeners) if ((await l(ctx, pass, feedback, reason)) === "handled") return;
    return this.end(ctx.run, "failed", reason, feedback);
  }

  /**
   * Pauses a Run: the turn has ended, the session is on the Run's volume. In one
   * transaction the state, running time, Inbox item and reservation change; then
   * the container stops. Nothing is live while paused (ADR 0007).
   */
  async pause(run: RunRow, reason: "inbox" | "environment" | "pause-all" | "disk" | "restore", item: { kind: NeedsYouKind; payload: Record<string, unknown> } | null, resume: ResumeAction): Promise<void> {
    const now = new Date();
    const runningMs = run.runningMs + (run.runningSince ? now.getTime() - run.runningSince.getTime() : 0);
    const def = (await this.load(run.id))!.def;
    const settings = await getSettings(this.deps.db);
    await this.deps.db.transaction(async (tx) => {
      await tx.update(schema.runs).set({ state: "paused", reason, runningSince: null, runningMs, resume }).where(eq(schema.runs.id, run.id));
      const opened = item ? await this.deps.inbox.openForRun(tx, run, item.kind, item.payload, def.inboxExpiryDays ?? settings.inboxExpiryDays) : null;
      await appendRunEvent(tx, run.id, "state", { state: "paused", reason, item: opened ? { id: opened.id, kind: opened.kind } : null });
      await this.deps.queue.release("run", run.id, tx);
    });
    await this.deps.tokens.revoke(runOwner(run.id), "all", "Run paused");
    await this.teardown(run.id);
  }

  /** Sends a paused Run back through admission. */
  async requeue(tx: Tx, runId: string, resume: ResumeAction | null, event: Record<string, unknown> = {}): Promise<void> {
    await tx.update(schema.runs).set({ state: "queued", reason: null, queuedAt: new Date(), ...(resume ? { resume } : {}) }).where(eq(schema.runs.id, runId));
    await appendRunEvent(tx, runId, "state", { state: "queued", ...event });
  }

  /** An Answer item: the answer goes to the resumed session. */
  private async onAnswered(item: InboxRow, answer: Record<string, unknown>): Promise<void> {
    const text = String(answer.text ?? "").trim();
    if (!text) throw new InboxError(400, "empty_answer", "Write an answer.");
    await this.serial(item.runId!, async () => {
      const [run] = await this.deps.db.select().from(schema.runs).where(eq(schema.runs.id, item.runId!));
      if (!run || run.state !== "paused") return;
      const resume = run.resume as ResumeAction;
      await this.deps.db.transaction(async (tx) => {
        if (!(await this.deps.inbox.resolve(tx, item.id, "answered", { text }))) return;
        await appendRunEvent(tx, run.id, "member_answered", { question: item.payload.question, answer: text });
        await this.requeue(tx, run.id, { kind: "continue", passId: (resume as { passId: string }).passId, text: `The Member answered your question.\n\nQuestion: ${String(item.payload.question)}\nAnswer: ${text}\n\nCarry on with the step.` });
      });
    });
    this.deps.queue.kick();
  }

  /** Ends a Run: state, reservation, Inbox and tokens in one go, then the container is removed and its logs kept. */
  async end(run: RunRow, state: EndState, reason: string | null, message: string | null): Promise<void> {
    const now = new Date();
    const runningMs = run.runningMs + (run.runningSince ? now.getTime() - run.runningSince.getTime() : 0);
    await this.deps.db.transaction(async (tx) => {
      await tx.update(schema.runs).set({ state, reason, errorMessage: message, endedAt: now, runningSince: null, runningMs, resume: null }).where(eq(schema.runs.id, run.id));
      await appendRunEvent(tx, run.id, "state", { state, reason, message });
      await this.deps.queue.release("run", run.id, tx);
      // Nothing is performed for a cancelled Run.
      if (state === "cancelled") await tx.update(schema.proposals).set({ state: "dropped", decidedAt: now }).where(and(eq(schema.proposals.runId, run.id), inArray(schema.proposals.state, ["recorded", "approved"])));
      await tx
        .update(schema.inboxItems)
        .set({ state: "cancelled", resolvedAt: now })
        .where(and(eq(schema.inboxItems.runId, run.id), eq(schema.inboxItems.tier, "needs_you"), eq(schema.inboxItems.state, "open")));
      await this.deps.inbox.fyi(tx, run.ownerId, FYI_KIND[state], { title: run.title, reason, message }, run.id);
    });
    await this.deps.tokens.revoke(runOwner(run.id), "all", `Run ${state}`);
    await this.teardown(run.id);
    for (const l of this.endListeners) await l({ ...run, state }).catch((e: unknown) => console.error("end listener failed", e));
  }

  /** Removes the Run's containers and network, keeping their logs on the data volume and the volumes for retention. */
  async teardown(runId: string): Promise<void> {
    const containers = await this.deps.launcher.list(runOwner(runId)).catch(() => []);
    const secrets = containers.length ? await this.deps.runSecrets.values(runId) : [];
    for (const c of containers) {
      const removed = await this.deps.launcher.remove(c.id).catch(() => null);
      if (!removed) continue;
      const dir = join(this.deps.config.dataDir, "runs", runId);
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${c.role}-${c.id.slice(0, 12)}.log`), redact(removed.logs, secrets));
      } catch {
        // the data volume is best effort for container logs
      }
      if (removed.oomKilled) await this.log(runId, "oom_killed", { role: c.role });
    }
    await this.deps.db.update(schema.runs).set({ containerId: null }).where(eq(schema.runs.id, runId));
    // Ports and their Preview URLs go with the container, and are leased again on resume.
    await releasePorts(this.deps, runOwner(runId));
    await this.deps.launcher.removeNetwork(runNames(runId).network).catch(() => undefined);
  }

  /** Anything unexpected ends the Run Failed, reason error. */
  private async crash(runId: string, error: unknown): Promise<void> {
    console.error(`run ${runId} failed`, error);
    const [run] = await this.deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
    if (!run || ["done", "failed", "cancelled"].includes(run.state)) return;
    await this.end(run, "failed", "error", (error as Error).message).catch((e: unknown) => console.error("ending a crashed run failed", e));
  }

  /** Warns on day 6 and ends Runs whose Needs-you item went unanswered for the expiry period. */
  async expireItems(now = new Date()): Promise<{ warned: number; expired: number }> {
    const due = await this.deps.inbox.dueForWarning(now);
    for (const item of due) {
      await this.deps.inbox.fyi(this.deps.db, item.recipientId, "expiry_warning", { itemId: item.id, kind: item.kind, expiresAt: item.expiresAt?.toISOString() }, item.runId);
    }
    await this.deps.inbox.markWarned(due.map((i) => i.id));
    const expired = await this.deps.inbox.expired(now);
    for (const item of expired) {
      if (!item.runId) continue;
      await this.serial(item.runId, async () => {
        const [run] = await this.deps.db.select().from(schema.runs).where(eq(schema.runs.id, item.runId!));
        await this.deps.db.transaction((tx) => this.deps.inbox.resolve(tx, item.id, "expired", null).then(() => undefined));
        if (run && run.state === "paused") await this.end(run, "failed", "expired", "Nobody answered its Inbox item in time.");
      });
    }
    return { warned: due.length, expired: expired.length };
  }

  /** Deletes ended Runs' volumes after the retention period (or sooner when the disk runs low), oldest first. */
  async pruneVolumes(now = new Date(), retentionDays = VOLUME_RETENTION_DAYS): Promise<number> {
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    const rows = await this.deps.db
      .select({ id: schema.runs.id })
      .from(schema.runs)
      .where(and(isNull(schema.runs.volumesDeletedAt), lte(schema.runs.endedAt, cutoff)))
      .orderBy(asc(schema.runs.endedAt));
    for (const { id } of rows) {
      // Every volume the Run owns: checkout, Harness session, runner state and Service data.
      const volumes = await this.deps.launcher.listVolumes(runOwner(id)).catch(() => []);
      for (const v of volumes) await this.deps.launcher.removeVolume(v.name).catch(() => undefined);
      await this.deps.db.update(schema.runs).set({ volumesDeletedAt: now }).where(eq(schema.runs.id, id));
    }
    return rows.length;
  }
}
