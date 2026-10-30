import { and, asc, eq, isNull, schema, sql } from "@one-loop/db";
import { isRepeat, type LoopDefinition } from "@one-loop/domain";
import type { TurnEnded } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { envNames } from "../environments/service.js";
import { InboxError, type InboxRow } from "../inbox/service.js";
import { QUEUES } from "../jobs.js";
import { runNames, runRepos } from "./container.js";
import type { PassRow, ResumeAction, RunCtx, RunEngine, RunRow } from "./engine.js";
import { appendRunEvent } from "./events.js";

type EnvRow = typeof schema.environments.$inferSelect;
type LeaseRow = typeof schema.leases.$inferSelect;

/** Warned in live activity at this share of the max hold. */
const HOLD_WARN_AT = 0.8;
const LOG_TAIL = 6_000;

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/** Hold time used: the Run's running time since the hold started, less time spent being repaired. */
export function holdUsed(lease: Pick<LeaseRow, "holdFromRunningMs" | "repairMs">, run: Pick<RunRow, "runningMs" | "runningSince">, now = new Date()): number {
  if (lease.holdFromRunningMs === null) return 0;
  return run.runningMs + (run.runningSince ? now.getTime() - run.runningSince.getTime() : 0) - lease.holdFromRunningMs - lease.repairMs;
}

/** "Waiting for qa (3rd)". */
export const waitingLabel = (environment: string, position: number) => `Waiting for ${environment} (${ordinal(position)})`;

/** A deploy's span: its step, or the repeating run around it, ending with the step whose pass ends it. */
export function spanOf(def: LoopDefinition, stepId: string): string[] {
  for (const s of def.steps) {
    if (isRepeat(s) && s.repeat.steps.some((x) => x.id === stepId)) return [...s.repeat.steps.map((x) => x.id).filter((id) => id !== s.repeat.until), s.repeat.until];
  }
  return [stepId];
}

/**
 * Deploy requests, the Environment queue and Leases (ADR 0011). A deploy Proposal gets its
 * yes first, then queues FIFO by approval time while the Run waits paused; the head is built
 * from the Run's checkout, and once live the Lease starts and the Run goes back through
 * admission onto the Environment's network. Every release redeploys the Baseline.
 */
export function registerDeploys(deps: AppDeps, engine: RunEngine) {
  const { db } = deps;
  const chains = new Map<string, Promise<void>>();
  /** One Environment does one thing at a time: deploy, release, serve. */
  const serialEnv = (envId: string, fn: () => Promise<void>) => {
    const next = (chains.get(envId) ?? Promise.resolve()).then(fn).catch((e: unknown) => console.error(`environment ${envId} failed`, e));
    chains.set(envId, next);
    return next;
  };

  const activeLease = async (runId: string): Promise<LeaseRow | null> => {
    const [l] = await db.select().from(schema.leases).where(and(eq(schema.leases.runId, runId), isNull(schema.leases.endedAt)));
    return l ?? null;
  };
  const envByName = async (name: string): Promise<EnvRow | null> => {
    const [e] = await db.select().from(schema.environments).where(eq(schema.environments.name, name));
    return e ?? null;
  };

  /** Queues the request (approved now); the Run waits, paused, until it's served. */
  async function enqueue(run: RunRow, env: EnvRow, passId: string, proposalId: string, pause?: () => Promise<void>): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.insert(schema.deployRequests).values({ environmentId: env.id, runId: run.id, passId, proposalId });
      await tx.update(schema.proposals).set({ state: "approved", decidedAt: new Date() }).where(eq(schema.proposals.id, proposalId));
      const position = await queuePosition(tx, env.id, run.id);
      await appendRunEvent(tx, run.id, "deploy_queued", { environment: env.name, position, label: waitingLabel(env.name, position) });
    });
    // The request exists before the Run shows as waiting; serving only takes paused Runs.
    if (pause) await pause();
    void serialEnv(env.id, () => serve(env.id));
  }

  async function queuePosition(tx: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0], envId: string, runId: string): Promise<number> {
    const queued = await tx.select({ runId: schema.deployRequests.runId }).from(schema.deployRequests).where(and(eq(schema.deployRequests.environmentId, envId), eq(schema.deployRequests.state, "queued"))).orderBy(asc(schema.deployRequests.approvedAt));
    return Math.max(1, queued.findIndex((q) => q.runId === runId) + 1);
  }

  // A turn that proposes a deploy hands the Run to the Environment's queue.
  engine.turnEndListeners.unshift(async (ctx: RunCtx, pass: PassRow, t: TurnEnded) => {
    if (ctx.run.pendingStop || t.stopReason === "cancelled" || t.error) return "continue";
    const call = t.proposals.find((p) => p.action === "deploy");
    const decl = ctx.steps[ctx.run.stepIndex]?.step.gated.find((g) => g.action === "deploy") as { environment: string; ask: boolean } | undefined;
    if (!call || !decl) return "continue";
    const refuse = async (message: string) => {
      await engine.failPass(ctx, pass, [{ kind: "command", ok: false, output: "", reasons: [message] }], message, "error");
      return "handled" as const;
    };
    const env = await envByName(decl.environment);
    if (!env) return refuse(`There's no Environment called ${decl.environment}.`);
    const [allowed] = await db.select().from(schema.environmentLoops).where(and(eq(schema.environmentLoops.environmentId, env.id), eq(schema.environmentLoops.loopId, ctx.run.loopId)));
    if (!allowed) return refuse(`This Loop isn't on ${env.name}'s allow list, so it can't deploy there.`);
    const held = await activeLease(ctx.run.id);
    if (held && held.environmentId !== env.id) return refuse("A Run holds one Environment at a time, and this one already holds another.");
    const needsYes = env.definition.needsYes || decl.ask;
    const [proposal] = await db.insert(schema.proposals).values({ runId: ctx.run.id, passId: pass.id, action: "deploy", args: call.args, declaration: decl as unknown as Record<string, unknown>, needsYes }).returning();
    await engine.log(ctx.run.id, "proposal_recorded", { passId: pass.id, proposalId: proposal!.id, action: "deploy", environment: env.name, needsYes });
    // The step carries on against the Environment once it's live.
    const resume: ResumeAction = { kind: "continue", passId: pass.id, text: `${env.name} now runs your commits, and your container is on its network: reach its services by name. Carry on with the step against it.` };
    if (needsYes) {
      await engine.pause(ctx.run, "inbox", { kind: "approve_deploy", payload: { proposalId: proposal!.id, passId: pass.id, environment: env.name, note: call.args.note ?? null, stepId: pass.stepId } }, resume);
      return "handled";
    }
    await enqueue(ctx.run, env, pass.id, proposal!.id, () => engine.pause(ctx.run, "environment", null, resume));
    return "handled";
  });

  // The yes comes before the queue, so the head can always be served at once.
  deps.inbox.onAnswer("approve_deploy", async (item: InboxRow, answer: Record<string, unknown>) => {
    const approve = answer.approve === true;
    const note = typeof answer.note === "string" ? answer.note.trim() : "";
    if (!approve && !note) throw new InboxError(400, "note_required", "Turning a deploy down needs a note: it's the agent's feedback.");
    const p = item.payload as { proposalId: string; passId: string; environment: string };
    await engine.serial(item.runId!, async () => {
      const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, item.runId!));
      if (!run || run.state !== "paused") return;
      if (!approve) {
        await db.transaction(async (tx) => {
          if (!(await deps.inbox.resolve(tx, item.id, "answered", { approve: false, note }))) return;
          await tx.update(schema.proposals).set({ state: "rejected", decidedAt: new Date(), note }).where(eq(schema.proposals.id, p.proposalId));
          await engine.requeue(tx, run.id, { kind: "rejected", passId: p.passId, feedback: `The Owner turned down the deploy to ${p.environment}: ${note}` });
        });
        deps.queue.kick();
        return;
      }
      const env = await envByName(p.environment);
      if (!env) throw new InboxError(409, "no_environment", `${p.environment} no longer exists.`);
      await db.transaction(async (tx) => {
        if (!(await deps.inbox.resolve(tx, item.id, "answered", { approve: true }))) return;
        await tx.update(schema.runs).set({ reason: "environment" }).where(eq(schema.runs.id, run.id));
      });
      await enqueue(run, env, p.passId, p.proposalId);
    });
  });

  /** Serves the head of the queue: builds from the Run's checkout; once live, the Lease starts. */
  async function serve(envId: string): Promise<void> {
    const [env] = await db.select().from(schema.environments).where(eq(schema.environments.id, envId));
    if (!env || env.maintenance || ["deploying", "being repaired"].includes(env.state)) return;
    const [holder] = await db.select().from(schema.leases).where(and(eq(schema.leases.environmentId, envId), isNull(schema.leases.endedAt)));
    const queued = await db.select().from(schema.deployRequests).where(and(eq(schema.deployRequests.environmentId, envId), eq(schema.deployRequests.state, "queued"))).orderBy(asc(schema.deployRequests.approvedAt));
    // While it's held, only the holder may deploy again (a repeating step deploys each Pass).
    const next = holder ? queued.find((q) => q.runId === holder.runId) : queued[0];
    if (!next) return;
    await db.update(schema.deployRequests).set({ state: "deploying" }).where(eq(schema.deployRequests.id, next.id));
    const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, next.runId));
    if (!run || run.state !== "paused") {
      await db.update(schema.deployRequests).set({ state: "cancelled" }).where(eq(schema.deployRequests.id, next.id));
      return serve(envId);
    }
    const repos = await runRepos(deps, run.workspaceId);
    await engine.log(run.id, "deploy_started", { environment: env.name });
    const res = await deps.environments.build(envId, { runId: run.id, checkoutVolume: runNames(run.id).checkout, repos: repos.map((r) => ({ repositoryId: r.repo.id, dir: r.dir })) });
    if (!res.ok) {
      // A failed deploy resets to Baseline; the step gets the logs as failed-Proof feedback.
      await db.update(schema.deployRequests).set({ state: "failed", error: res.error, commits: res.commits }).where(eq(schema.deployRequests.id, next.id));
      if (holder) await db.update(schema.leases).set({ endedAt: new Date(), endReason: "failed" }).where(eq(schema.leases.id, holder.id));
      await db.transaction(async (tx) => {
        if (next.proposalId) await tx.update(schema.proposals).set({ state: "failed", result: { error: res.error } }).where(eq(schema.proposals.id, next.proposalId));
        await appendRunEvent(tx, run.id, "deploy_failed", { environment: env.name, error: res.error });
        await engine.requeue(tx, run.id, { kind: "rejected", passId: next.passId, feedback: `The deploy to ${env.name} failed: ${res.error}\n\n${res.log.slice(-LOG_TAIL)}` });
      });
      deps.queue.kick();
      await deps.environments.deployBaseline(envId);
      return serve(envId);
    }
    const ctx = (await engine.load(run.id))!;
    const [pass] = await db.select().from(schema.passes).where(eq(schema.passes.id, next.passId));
    await db.transaction(async (tx) => {
      await tx.update(schema.deployRequests).set({ state: "served", servedAt: new Date(), commits: res.commits }).where(eq(schema.deployRequests.id, next.id));
      if (holder) await tx.update(schema.leases).set({ requestId: next.id }).where(eq(schema.leases.id, holder.id));
      else await tx.insert(schema.leases).values({ environmentId: envId, runId: run.id, requestId: next.id, loopVersionId: run.loopVersionId, span: spanOf(ctx.def, pass!.stepId) });
      await tx.update(schema.environments).set({ state: "leased", lastLog: res.log, lastError: null }).where(eq(schema.environments.id, envId));
      if (next.proposalId) await tx.update(schema.proposals).set({ state: "performed", result: { commits: res.commits } }).where(eq(schema.proposals.id, next.proposalId));
      const label = res.commits.map((c) => `${c.dir} ${c.commit ? c.commit.slice(0, 8) : "(baseline)"}`).join(", ");
      await appendRunEvent(tx, run.id, "deploy_live", { environment: env.name, commits: res.commits, label });
      // Back through admission; on start it joins the Environment's network.
      await engine.requeue(tx, run.id, null);
    });
    deps.queue.kick();
  }

  /** Ends a Lease, takes the Run off the network, resets to Baseline, then serves the next request. */
  async function release(lease: LeaseRow, reason: string): Promise<void> {
    const ended = await db.update(schema.leases).set({ endedAt: new Date(), endReason: reason }).where(and(eq(schema.leases.id, lease.id), isNull(schema.leases.endedAt))).returning();
    if (!ended.length) return;
    const [run] = await db.select({ containerId: schema.runs.containerId }).from(schema.runs).where(eq(schema.runs.id, lease.runId));
    if (run?.containerId) await deps.launcher.disconnectNetwork(envNames(lease.environmentId).network, run.containerId).catch(() => undefined);
    await engine.log(lease.runId, "lease_ended", { reason });
    void serialEnv(lease.environmentId, async () => {
      await deps.environments.deployBaseline(lease.environmentId);
      await serve(lease.environmentId);
    });
  }

  // Running again: join the Environment's network; the hold clock starts on the first run after it went live.
  engine.startedListeners.push(async (ctx: RunCtx) => {
    const lease = await activeLease(ctx.run.id);
    if (!lease) return;
    if (ctx.run.containerId) await deps.launcher.connectNetwork(envNames(lease.environmentId).network, ctx.run.containerId, []).catch(() => undefined);
    if (lease.holdFromRunningMs === null) await db.update(schema.leases).set({ holdFromRunningMs: ctx.run.runningMs }).where(eq(schema.leases.id, lease.id));
  });

  // The span ends when its last step passes.
  engine.onPassed.push(async (ctx: RunCtx, pass: PassRow) => {
    const lease = await activeLease(ctx.run.id);
    if (lease && lease.span.at(-1) === pass.stepId) await release(lease, "span_end");
    return "continue";
  });

  engine.endListeners.push(async (run: RunRow) => {
    const lease = await activeLease(run.id);
    if (lease) await release(lease, "run_ended");
    const cancelled = await db.update(schema.deployRequests).set({ state: "cancelled" }).where(and(eq(schema.deployRequests.runId, run.id), eq(schema.deployRequests.state, "queued"))).returning();
    for (const envId of new Set(cancelled.map((c) => c.environmentId))) void serialEnv(envId, () => serve(envId));
  });

  // A lost hold (expired, force-released, a deploy that couldn't be repaired) cancels the turn; when it ends, the step fails its Proof.
  engine.turnEndListeners.unshift(async (ctx: RunCtx, pass: PassRow) => {
    const pending = ctx.run.pendingStop as { kind?: string; message?: string } | null;
    if (pending?.kind !== "lease_lost") return "continue";
    await db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, ctx.run.id));
    const message = pending.message ?? "The Environment hold was lost.";
    await engine.failPass({ ...ctx, run: { ...ctx.run, pendingStop: null } }, pass, [{ kind: "command", ok: false, output: "", reasons: [message] }], message, "proof");
    return "handled";
  });

  /** The holding step fails its Proof: now if no turn is running, else when the cancelled turn ends. */
  async function failHoldingStep(runId: string, message: string): Promise<void> {
    const claimed = await db.update(schema.runs).set({ pendingStop: { kind: "lease_lost", message } }).where(and(eq(schema.runs.id, runId), eq(schema.runs.state, "running"), sql`${schema.runs.pendingStop} is null`)).returning();
    if (!claimed.length) return;
    const res = (await deps.gateway.control({ kind: "run", id: runId }, { op: "cancel", reason: message }).catch(() => ({ cancelled: false }))) as { cancelled: boolean };
    if (res.cancelled) return;
    await db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, runId));
    const ctx = await engine.load(runId);
    const [pass] = await db.select().from(schema.passes).where(and(eq(schema.passes.runId, runId), eq(schema.passes.state, "running")));
    if (ctx && pass) await engine.serial(runId, () => engine.failPass(ctx, pass, [{ kind: "command", ok: false, output: "", reasons: [message] }], message, "proof"));
  }

  /** Warns, then ends, holds that run past the Environment's max hold time (running time only). */
  async function checkHolds(now = new Date()): Promise<number> {
    const rows = await db
      .select({ lease: schema.leases, run: schema.runs, env: schema.environments })
      .from(schema.leases)
      .innerJoin(schema.runs, eq(schema.runs.id, schema.leases.runId))
      .innerJoin(schema.environments, eq(schema.environments.id, schema.leases.environmentId))
      .where(and(isNull(schema.leases.endedAt), sql`${schema.leases.holdFromRunningMs} is not null`));
    let expired = 0;
    for (const { lease, run, env } of rows) {
      if (lease.repairStartedAt) continue;
      const used = holdUsed(lease, run, now);
      const max = env.definition.maxHoldMinutes * 60_000;
      if (used >= max) {
        expired++;
        await release(lease, "max_hold");
        await failHoldingStep(run.id, `The hold on ${env.name} ran out before the step finished.`);
      } else if (used >= max * HOLD_WARN_AT && !lease.warnedAt) {
        await db.update(schema.leases).set({ warnedAt: now }).where(eq(schema.leases.id, lease.id));
        await engine.log(run.id, "lease_hold_warning", { environment: env.name, leftMinutes: Math.ceil((max - used) / 60_000) });
      }
    }
    return expired;
  }

  engine.workers.push(async () => {
    await deps.jobs.work(QUEUES.leaseWatchdog, () => checkHolds().then(() => undefined));
    await deps.jobs.schedule(QUEUES.leaseWatchdog, "* * * * *");
  });

  /** Where a waiting Run stands, for the Run page. */
  async function waitingFor(runId: string): Promise<{ environment: string; position: number; label: string } | null> {
    const [req] = await db
      .select({ envId: schema.deployRequests.environmentId, name: schema.environments.name })
      .from(schema.deployRequests)
      .innerJoin(schema.environments, eq(schema.environments.id, schema.deployRequests.environmentId))
      .where(and(eq(schema.deployRequests.runId, runId), sql`${schema.deployRequests.state} in ('queued', 'deploying')`));
    if (!req) return null;
    const position = await queuePosition(db, req.envId, runId);
    return { environment: req.name, position, label: waitingLabel(req.name, position) };
  }

  return { serve: (envId: string) => serialEnv(envId, () => serve(envId)), serialEnv, checkHolds, waitingFor, release, failHoldingStep, activeLease, queuePosition: (envId: string, runId: string) => queuePosition(db, envId, runId) };
}

export type Deploys = ReturnType<typeof registerDeploys>;
