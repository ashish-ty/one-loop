import { and, asc, eq, isNull, schema, sql } from "@one-loop/db";
import { audit } from "../audit.js";
import type { AppDeps } from "../context.js";
import { EnvironmentError } from "../environments/service.js";
import { QUEUES } from "../jobs.js";
import { runNames, runRepos } from "./container.js";
import type { Deploys } from "./deploys.js";
import type { RunEngine } from "./engine.js";

/**
 * What keeps Environments honest (ADR 0011): a reconcile loop that health-checks them and
 * repairs a lost deploy once, and the Admin's queue controls.
 */
export function registerEnvOps(deps: AppDeps, engine: RunEngine, deploys: Deploys) {
  const { db } = deps;

  async function logRepair(environmentId: string, runId: string | null, outcome: string, detail: string): Promise<void> {
    await db.insert(schema.envRepairs).values({ environmentId, runId, outcome, detail });
  }

  /** Redeploys the holder's commit once, with the hold clock paused; a second failure is a failed deploy. */
  async function repair(env: typeof schema.environments.$inferSelect): Promise<void> {
    const lease = (await db.select().from(schema.leases).where(and(eq(schema.leases.environmentId, env.id), isNull(schema.leases.endedAt))))[0];
    if (!lease) return;
    const started = new Date();
    await db.update(schema.environments).set({ state: "being repaired" }).where(eq(schema.environments.id, env.id));
    await db.update(schema.leases).set({ repairStartedAt: started }).where(eq(schema.leases.id, lease.id));
    await engine.log(lease.runId, "environment_repair_started", { environment: env.name });
    const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, lease.runId));
    const [request] = await db.select().from(schema.deployRequests).where(eq(schema.deployRequests.id, lease.requestId));
    const commits = Object.fromEntries((request?.commits ?? []).flatMap((c) => (c.commit ? [[c.dir, c.commit]] : [])));
    const repos = run ? await runRepos(deps, run.workspaceId) : [];
    const res = await deps.environments.build(env.id, { runId: lease.runId, checkoutVolume: runNames(lease.runId).checkout, repos: repos.map((r) => ({ repositoryId: r.repo.id, dir: r.dir })), commits });
    const paused = Date.now() - started.getTime();
    if (res.ok) {
      await db.update(schema.leases).set({ repairStartedAt: null, repairMs: sql`${schema.leases.repairMs} + ${paused}` }).where(eq(schema.leases.id, lease.id));
      await db.update(schema.environments).set({ state: "leased", lastLog: res.log }).where(eq(schema.environments.id, env.id));
      await logRepair(env.id, lease.runId, "repaired", `Redeployed ${res.commits.map((c) => `${c.dir} ${c.commit?.slice(0, 8) ?? "(baseline)"}`).join(", ")}.`);
      await engine.log(lease.runId, "environment_repaired", { environment: env.name });
      if (run) await deps.inbox.fyi(db, run.ownerId, "env_repaired", { environment: env.name, runTitle: run.title }, run.id);
      return;
    }
    await db.update(schema.leases).set({ repairStartedAt: null }).where(eq(schema.leases.id, lease.id));
    await db.update(schema.environments).set({ lastLog: res.log }).where(eq(schema.environments.id, env.id));
    await logRepair(env.id, lease.runId, "failed", res.error ?? "The repair failed.");
    await engine.log(lease.runId, "environment_repair_failed", { environment: env.name, error: res.error });
    await deploys.release(lease, "failed");
    await deploys.failHoldingStep(lease.runId, `${env.name} was lost and couldn't be repaired: ${res.error}\n\n${res.log.slice(-4000)}`);
  }

  /** Checks every Environment's health; a lost Baseline is redeployed, a lost deploy repaired. */
  async function reconcile(): Promise<number> {
    const envs = await db.select().from(schema.environments).where(sql`${schema.environments.state} in ('baseline', 'leased')`);
    let repaired = 0;
    for (const { id } of envs) {
      if (await deps.environments.checkHealth(id)) continue;
      // Re-check on the Environment's chain: a deploy may have started meanwhile.
      await deploys.serialEnv(id, async () => {
        const [env] = await db.select().from(schema.environments).where(eq(schema.environments.id, id));
        if (!env || (env.state !== "baseline" && env.state !== "leased") || (await deps.environments.checkHealth(id))) return;
        repaired++;
        if (env.state === "leased") return repair(env);
        await logRepair(id, null, "baseline_redeployed", "The Baseline stopped answering its health check.");
        await deps.environments.deployBaseline(id);
        // Serving runs on this same chain: queue it behind the redeploy.
        void deploys.serve(id);
      });
    }
    return repaired;
  }

  engine.workers.push(async () => {
    await deps.jobs.work(QUEUES.envReconcile, () => reconcile().then(() => undefined));
    await deps.jobs.schedule(QUEUES.envReconcile, "*/2 * * * *");
  });

  async function queuedRequest(requestId: string) {
    const [req] = await db.select().from(schema.deployRequests).where(eq(schema.deployRequests.id, requestId));
    if (!req || req.state !== "queued") throw new EnvironmentError(404, "not_queued", "That request isn't waiting in the queue.");
    return req;
  }

  /** Cancels a waiting request: the step gets it back as a failed Proof. */
  async function cancelRequest(requestId: string, actorId: string): Promise<void> {
    const req = await queuedRequest(requestId);
    const [env] = await db.select().from(schema.environments).where(eq(schema.environments.id, req.environmentId));
    await engine.serial(req.runId, async () => {
      await db.transaction(async (tx) => {
        await tx.update(schema.deployRequests).set({ state: "cancelled", error: "cancelled by an Admin" }).where(eq(schema.deployRequests.id, req.id));
        if (req.proposalId) await tx.update(schema.proposals).set({ state: "dropped", decidedAt: new Date(), note: "An Admin cancelled the deploy request." }).where(eq(schema.proposals.id, req.proposalId));
        await engine.requeue(tx, req.runId, { kind: "rejected", passId: req.passId, feedback: `An Admin cancelled the deploy request to ${env?.name ?? "the Environment"}.` });
      });
    });
    deps.queue.kick();
    await audit(db, { actorId, action: "environment.request_cancelled", recordType: "environment", recordId: req.environmentId, details: { runId: req.runId } });
  }

  async function moveToFront(requestId: string, actorId: string): Promise<void> {
    const req = await queuedRequest(requestId);
    const [head] = await db.select().from(schema.deployRequests).where(and(eq(schema.deployRequests.environmentId, req.environmentId), eq(schema.deployRequests.state, "queued"))).orderBy(asc(schema.deployRequests.approvedAt)).limit(1);
    if (head && head.id !== req.id) await db.update(schema.deployRequests).set({ approvedAt: new Date(head.approvedAt.getTime() - 1) }).where(eq(schema.deployRequests.id, req.id));
    await audit(db, { actorId, action: "environment.request_moved_to_front", recordType: "environment", recordId: req.environmentId, details: { runId: req.runId } });
    await deploys.serve(req.environmentId);
  }

  /** Ends the holder's Lease now: its step gets a failed Proof and its Owner an FYI. */
  async function forceRelease(environmentId: string, actorId: string): Promise<void> {
    const [lease] = await db.select().from(schema.leases).where(and(eq(schema.leases.environmentId, environmentId), isNull(schema.leases.endedAt)));
    if (!lease) throw new EnvironmentError(409, "not_held", "Nobody holds this Environment.");
    const [env] = await db.select().from(schema.environments).where(eq(schema.environments.id, environmentId));
    const [run] = await db.select().from(schema.runs).where(eq(schema.runs.id, lease.runId));
    await deploys.release(lease, "force_released");
    await deploys.failHoldingStep(lease.runId, `An Admin force-released ${env!.name} before the step finished.`);
    if (run) await deps.inbox.fyi(db, run.ownerId, "env_force_released", { environment: env!.name, runTitle: run.title }, run.id);
    await audit(db, { actorId, action: "environment.force_released", recordType: "environment", recordId: environmentId, details: { runId: lease.runId } });
  }

  /** Maintenance holds the queue; turning it off serves the next request. */
  async function setMaintenance(environmentId: string, on: boolean, actorId: string): Promise<void> {
    await db.update(schema.environments).set({ maintenance: on }).where(eq(schema.environments.id, environmentId));
    await audit(db, { actorId, action: on ? "environment.maintenance_on" : "environment.maintenance_off", recordType: "environment", recordId: environmentId });
    if (!on) await deploys.serve(environmentId);
  }

  return { reconcile, cancelRequest, moveToFront, forceRelease, setMaintenance };
}

export type EnvOps = ReturnType<typeof registerEnvOps>;
