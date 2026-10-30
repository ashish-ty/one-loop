import { and, asc, desc, eq, inArray, isNull, schema } from "@one-loop/db";
import { environmentInputSchema, sourceEnvName, validateEnvironment, type EnvironmentDef } from "@one-loop/domain";
import type { GitCredential, RepoRef } from "@one-loop/git-providers";
import type { Owner } from "@one-loop/protocol";
import { audit } from "../audit.js";
import type { AppDeps } from "../context.js";
import { QUEUES } from "../jobs.js";
import { redact } from "../redact.js";
import { leasePorts } from "../runs/ports.js";

type EnvRow = typeof schema.environments.$inferSelect;
export type EnvDefinition = typeof schema.environments.$inferSelect.definition;

/** While it's held or changing, edits wait for the next reset to Baseline. */
const BUSY = ["deploying", "leased", "being repaired"];
const LOG_LIMIT = 200_000;
/** Where the compose file's Repository is checked out at its pinned ref. */
export const COMPOSE_DIR = "one-loop-compose";

export class EnvironmentError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** A Run's checkout to deploy from: which of its Repositories sit in which directory. */
export interface RunSource {
  runId: string;
  checkoutVolume: string;
  repos: Array<{ repositoryId: string; dir: string }>;
  /** A repair redeploys these commits (by the Environment's directory), not the checkout's HEAD now. */
  commits?: Record<string, string>;
}

export interface DeployOutcome {
  ok: boolean;
  error: string | null;
  log: string;
  commits: Array<{ repositoryId: string; dir: string; commit: string | null }>;
}

export const envOwner = (id: string): Owner => ({ kind: "env", id });
export const envNames = (id: string) => ({ source: `ol-env-${id}-src`, network: `ol-env-${id}`, project: `ol-env-${id}` });

const toDefinition = (d: EnvironmentDef): EnvDefinition => {
  const { name: _name, ...rest } = d;
  return rest;
};

/**
 * Environments (ADR 0011): an Admin's definition, deployed as a Compose project the launcher
 * runs, from a compose file at a pinned ref and each built Repository at its Baseline.
 */
export class EnvironmentService {
  constructor(private readonly deps: AppDeps) {}

  async startWorkers(): Promise<void> {
    await this.deps.jobs.work<{ environmentId: string }>(QUEUES.envDeploy, ({ environmentId }) => this.deployBaseline(environmentId).then(() => undefined));
  }

  private async check(raw: unknown): Promise<EnvironmentDef> {
    const parsed = environmentInputSchema.safeParse(raw);
    if (!parsed.success) throw new EnvironmentError(400, "invalid_environment", parsed.error.issues.map((i) => `${i.path.join(".") || "Environment"}: ${i.message}`).join(" "));
    const problems = validateEnvironment(parsed.data);
    const ids = [parsed.data.composeRepositoryId, ...parsed.data.repositories.map((r) => r.repositoryId)];
    const found = await this.deps.db.select({ id: schema.repositories.id }).from(schema.repositories).where(inArray(schema.repositories.id, ids));
    if (found.length !== new Set(ids).size) problems.push("A chosen Repository isn't connected.");
    if (problems.length) throw new EnvironmentError(400, "invalid_environment", problems.join(" "));
    return parsed.data;
  }

  async create(raw: unknown, actorId: string): Promise<EnvRow> {
    const def = await this.check(raw);
    const [taken] = await this.deps.db.select({ id: schema.environments.id }).from(schema.environments).where(eq(schema.environments.name, def.name));
    if (taken) throw new EnvironmentError(409, "name_taken", `An Environment named ${def.name} already exists.`);
    const [env] = await this.deps.db.insert(schema.environments).values({ name: def.name, definition: toDefinition(def), createdBy: actorId }).returning();
    await audit(this.deps.db, { actorId, action: "environment.created", recordType: "environment", recordId: env!.id, details: { name: def.name } });
    // The Baseline deploys on create.
    await this.deps.jobs.send(QUEUES.envDeploy, { environmentId: env!.id });
    return env!;
  }

  /** Applies now, or at the next reset to Baseline while the Environment is held ("pending change"). */
  async update(id: string, raw: unknown, actorId: string): Promise<{ pending: boolean }> {
    const env = await this.load(id);
    const def = await this.check(raw);
    if (def.name !== env.name) throw new EnvironmentError(400, "rename", "An Environment's name can't change: Loops and Runs name it.");
    const pending = BUSY.includes(env.state);
    if (pending) await this.deps.db.update(schema.environments).set({ pendingDefinition: toDefinition(def), updatedAt: new Date() }).where(eq(schema.environments.id, id));
    else {
      await this.deps.db.update(schema.environments).set({ definition: toDefinition(def), pendingDefinition: null, state: "deploying", updatedAt: new Date() }).where(eq(schema.environments.id, id));
      await this.deps.jobs.send(QUEUES.envDeploy, { environmentId: id });
    }
    await audit(this.deps.db, { actorId, action: "environment.updated", recordType: "environment", recordId: id, details: { pending } });
    return { pending };
  }

  async load(id: string): Promise<EnvRow> {
    const [env] = await this.deps.db.select().from(schema.environments).where(eq(schema.environments.id, id));
    if (!env) throw new EnvironmentError(404, "not_found", "No such Environment.");
    return env;
  }

  /** Only Catalog Loops can be on an allow list: a Personal Loop never deploys (ADR 0025). */
  async setAllowList(id: string, loopIds: string[], actorId: string): Promise<void> {
    await this.load(id);
    const rows = loopIds.length ? await this.deps.db.select({ id: schema.loops.id, home: schema.loops.home, name: schema.loops.name }).from(schema.loops).where(inArray(schema.loops.id, loopIds)) : [];
    if (rows.length !== new Set(loopIds).size) throw new EnvironmentError(404, "loop_not_found", "No such Loop.");
    const notCatalog = rows.filter((l) => l.home !== "catalog");
    if (notCatalog.length) throw new EnvironmentError(400, "not_catalog", `Only Catalog Loops can deploy to an Environment: ${notCatalog.map((l) => l.name).join(", ")} isn't one.`);
    await this.deps.db.transaction(async (tx) => {
      await tx.delete(schema.environmentLoops).where(eq(schema.environmentLoops.environmentId, id));
      if (loopIds.length) await tx.insert(schema.environmentLoops).values([...new Set(loopIds)].map((loopId) => ({ environmentId: id, loopId })));
    });
    await audit(this.deps.db, { actorId, action: "environment.allow_list_changed", recordType: "environment", recordId: id, details: { loops: rows.map((l) => l.name) } });
  }

  private async buildCredential(repo: typeof schema.repositories.$inferSelect): Promise<GitCredential> {
    const ref: RepoRef = { host: repo.host, externalId: repo.externalId, fullPath: repo.fullPath, defaultBranch: repo.defaultBranch, canPush: false, cloneUrl: repo.cloneUrl };
    const provider = this.deps.providers[repo.host];
    if (!provider) throw new Error(`${repo.host} isn't configured`);
    return provider.mintBuildCredential({ repo: ref, repoCredential: (await this.deps.repoCredentials.forBuild(repo.id)) ?? undefined });
  }

  /** Clones one Repository at a ref into the source volume. */
  private async clone(env: EnvRow, repositoryId: string, dir: string, ref: string, log: (t: string) => void): Promise<boolean> {
    const [repo] = await this.deps.db.select().from(schema.repositories).where(eq(schema.repositories.id, repositoryId));
    if (!repo) return log(`A Repository of this Environment isn't connected anymore.\n`), false;
    const names = envNames(env.id);
    const cred = await this.buildCredential(repo);
    try {
      const res = await this.deps.launcher.git({ owner: { kind: "git", id: `env-${env.id}`.slice(0, 64) }, op: "clone", volume: names.source, network: names.network, hostGateway: true, repos: [{ url: repo.cloneUrl, dir, base: ref }], credential: { username: cred.gitUsername, token: cred.token } });
      log(`==> clone ${repo.fullPath}@${ref} into ${dir}\n${res.logs}`);
      return res.ok;
    } finally {
      await cred.revoke().catch(() => undefined);
    }
  }

  /** One health check now, for the reconcile loop. */
  async checkHealth(id: string): Promise<boolean> {
    const env = await this.load(id);
    const res = await this.deps.launcher.runOnce({ owner: envOwner(env.id), role: "health", image: this.deps.config.runBaseImage, entrypoint: ["sh", "-c"], cmd: [env.definition.healthCheck.cmd], network: envNames(env.id).network, limits: { cpus: 0.5, memoryMb: 256 }, timeoutSec: 60 });
    return res.exitCode === 0;
  }

  /** The health check: a command from a container on the Environment's network, retried until its timeout. */
  private async healthy(env: EnvRow, log: (t: string) => void): Promise<boolean> {
    const { cmd, timeoutSec } = env.definition.healthCheck;
    const deadline = Date.now() + timeoutSec * 1000;
    for (let attempt = 1; Date.now() < deadline; attempt++) {
      const res = await this.deps.launcher.runOnce({ owner: envOwner(env.id), role: "health", image: this.deps.config.runBaseImage, entrypoint: ["sh", "-c"], cmd: [cmd], network: envNames(env.id).network, limits: { cpus: 0.5, memoryMb: 256 }, timeoutSec: 60 });
      if (res.exitCode === 0) return log(`==> health check passed (try ${attempt})\n`), true;
      if (attempt === 1 || Date.now() + 3000 >= deadline) log(`==> health check failed (try ${attempt}): ${res.logs.trim().split("\n").slice(-3).join(" ")}\n`);
      await new Promise((r) => setTimeout(r, 3000));
    }
    return false;
  }

  /** Copies each Repository's committed HEAD from a Run's checkout into the source volume. */
  private async copyFromRun(env: EnvRow, from: RunSource, pairs: Array<{ envDir: string; runDir: string }>, log: (t: string) => void): Promise<Map<string, string> | null> {
    const q = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`;
    const rev = (envDir: string) => (from.commits?.[envDir] && /^[0-9a-f]{40}$/.test(from.commits[envDir]!) ? from.commits[envDir]! : "HEAD");
    const script = pairs.map(({ envDir, runDir }) => `rm -rf /workspace/${q(envDir)} && mkdir -p /workspace/${q(envDir)} && git -c safe.directory='*' -C /run-checkout/${q(runDir)} archive --format=tar ${rev(envDir)} | tar -x -C /workspace/${q(envDir)} && echo "COMMIT ${envDir} $(git -c safe.directory='*' -C /run-checkout/${q(runDir)} rev-parse ${rev(envDir)})"`).join(" && ");
    const res = await this.deps.launcher.runOnce({
      owner: envOwner(env.id),
      role: "deploy-copy",
      image: this.deps.config.runBaseImage,
      entrypoint: ["sh", "-c"],
      cmd: [script],
      volumes: [
        { name: envNames(env.id).source, mountPath: "/workspace" },
        // The Run's commits, straight from its checkout volume: nothing is pushed.
        { name: from.checkoutVolume, mountPath: "/run-checkout", readOnly: true },
      ],
      limits: { cpus: 1, memoryMb: 512 },
      timeoutSec: 300,
    });
    log(`==> commits from the Run's checkout\n${res.logs}`);
    if (res.exitCode !== 0) return null;
    return new Map([...res.logs.matchAll(/^COMMIT (\S+) ([0-9a-f]{40})$/gm)].map((m) => [m[1]!, m[2]!]));
  }

  /**
   * Builds and starts the Environment: the compose file from its pinned ref; each built Repository
   * from the Run's checkout when the Run has it, else at its Baseline; then the health check.
   */
  async build(id: string, from: RunSource | null): Promise<DeployOutcome> {
    let env = await this.load(id);
    // A pending change applies at the next reset to Baseline.
    if (!from && env.pendingDefinition) {
      [env] = (await this.deps.db.update(schema.environments).set({ definition: env.pendingDefinition, pendingDefinition: null }).where(eq(schema.environments.id, id)).returning()) as [EnvRow];
    }
    // A repair keeps showing as one while it rebuilds.
    await this.deps.db.update(schema.environments).set({ state: env.state === "being repaired" ? "being repaired" : "deploying", lastError: null }).where(eq(schema.environments.id, id));
    const def = env.definition;
    const names = envNames(id);
    const owner = envOwner(id);
    const secrets = await this.deps.secrets.revealAll("environment_secret", id);
    let out = "";
    const log = (t: string) => void (out += redact(t, secrets.map((s) => s.value)));
    const fail = (error: string): DeployOutcome => (log(`==> ${error}\n`), { ok: false, error, log: out.slice(-LOG_LIMIT), commits: [] });
    try {
      await this.deps.launcher.ensureNetwork(names.network, owner);
      await this.deps.launcher.composeDown({ owner, project: names.project, volume: names.source }).catch(() => undefined);
      await this.deps.launcher.removeVolume(names.source).catch(() => undefined);
      await this.deps.launcher.ensureVolume(names.source, owner);
      // The compose file only ever comes from the pinned ref, never a Run's checkout.
      if (!(await this.clone(env, def.composeRepositoryId, COMPOSE_DIR, def.composeRef, log))) return fail("Cloning the compose file's Repository failed.");
      const fromRun = new Map((from?.repos ?? []).map((r) => [r.repositoryId, r.dir]));
      for (const r of def.repositories) {
        if (fromRun.has(r.repositoryId)) continue;
        if (!(await this.clone(env, r.repositoryId, r.dir, r.baseline, log))) return fail(`Cloning ${r.dir} at its Baseline ${r.baseline} failed.`);
      }
      const pairs = def.repositories.filter((r) => fromRun.has(r.repositoryId)).map((r) => ({ envDir: r.dir, runDir: fromRun.get(r.repositoryId)! }));
      const commitsByDir = from && pairs.length ? await this.copyFromRun(env, from, pairs, log) : new Map<string, string>();
      if (!commitsByDir) return fail("Copying the Run's commits failed.");
      const ports = await leasePorts(this.deps, owner, Array.from({ length: def.portCount }, (_, i) => ({ name: `port-${i + 1}`, port: i + 1 })));
      const env_ = {
        ...Object.fromEntries(secrets.map((s) => [s.name, s.value])),
        ...Object.fromEntries(ports.map((p, i) => [`ONE_LOOP_PORT_${i + 1}`, String(p.hostPort)])),
        ...Object.fromEntries(def.repositories.map((r) => [sourceEnvName(r.dir), `/src/${r.dir}`])),
      };
      const up = await this.deps.launcher.composeUp({ owner, project: names.project, volume: names.source, composeFile: `${COMPOSE_DIR}/${def.composePath}`, network: names.network, env: env_, ports: ports.map((p) => p.hostPort), timeoutSec: 900 });
      log(`==> compose up\n${up.logs}`);
      if (!up.ok) return fail(up.problems.length ? `The compose file was refused: ${up.problems.join(" ")}` : "The deploy failed.");
      if (!(await this.healthy(env, log))) return fail(`The health check didn't pass within ${def.healthCheck.timeoutSec}s.`);
      const commits = def.repositories.map((r) => ({ repositoryId: r.repositoryId, dir: r.dir, commit: commitsByDir.get(r.dir) ?? null }));
      return { ok: true, error: null, log: out.slice(-LOG_LIMIT), commits };
    } catch (error) {
      return fail(`The deploy failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Deploys the Baseline, as on create, on change and after every release. */
  async deployBaseline(id: string): Promise<"baseline" | "failed"> {
    const res = await this.build(id, null);
    await this.deps.db
      .update(schema.environments)
      .set(res.ok ? { state: "baseline", deployedAt: new Date(), lastLog: res.log } : { state: "failed", lastError: res.error, lastLog: res.log })
      .where(eq(schema.environments.id, id));
    return res.ok ? "baseline" : "failed";
  }

  private async holderView(id: string) {
    const [row] = await this.deps.db
      .select({ lease: schema.leases, run: schema.runs, owner: schema.members.displayName, version: schema.loopVersions.version, loop: schema.loops.name, request: schema.deployRequests })
      .from(schema.leases)
      .innerJoin(schema.runs, eq(schema.runs.id, schema.leases.runId))
      .innerJoin(schema.members, eq(schema.members.id, schema.runs.ownerId))
      .innerJoin(schema.loopVersions, eq(schema.loopVersions.id, schema.leases.loopVersionId))
      .innerJoin(schema.loops, eq(schema.loops.id, schema.loopVersions.loopId))
      .innerJoin(schema.deployRequests, eq(schema.deployRequests.id, schema.leases.requestId))
      .where(and(eq(schema.leases.environmentId, id), isNull(schema.leases.endedAt)));
    if (!row) return null;
    const env = await this.load(id);
    // Running time since the hold started; time spent being repaired doesn't count.
    const used = row.lease.holdFromRunningMs === null ? 0 : row.run.runningMs + (row.run.runningSince ? Date.now() - row.run.runningSince.getTime() : 0) - row.lease.holdFromRunningMs - row.lease.repairMs;
    return {
      runId: row.run.id,
      runShortId: row.run.shortId,
      runTitle: row.run.title,
      owner: row.owner,
      loop: `${row.loop} v${row.version}`,
      commits: row.request.commits,
      holdLeftMs: Math.max(0, env.definition.maxHoldMinutes * 60_000 - used),
      holdStarted: row.lease.holdFromRunningMs !== null,
    };
  }

  private async queueView(id: string) {
    const rows = await this.deps.db
      .select({ request: schema.deployRequests, title: schema.runs.title, shortId: schema.runs.shortId })
      .from(schema.deployRequests)
      .innerJoin(schema.runs, eq(schema.runs.id, schema.deployRequests.runId))
      .where(and(eq(schema.deployRequests.environmentId, id), eq(schema.deployRequests.state, "queued")))
      .orderBy(asc(schema.deployRequests.approvedAt));
    return rows.map((r, i) => ({ id: r.request.id, position: i + 1, runId: r.request.runId, runShortId: r.shortId, runTitle: r.title, approvedAt: r.request.approvedAt }));
  }

  private async recentLeases(id: string) {
    const rows = await this.deps.db
      .select({ lease: schema.leases, shortId: schema.runs.shortId, version: schema.loopVersions.version, loop: schema.loops.name })
      .from(schema.leases)
      .innerJoin(schema.runs, eq(schema.runs.id, schema.leases.runId))
      .innerJoin(schema.loopVersions, eq(schema.loopVersions.id, schema.leases.loopVersionId))
      .innerJoin(schema.loops, eq(schema.loops.id, schema.loopVersions.loopId))
      .where(eq(schema.leases.environmentId, id))
      .orderBy(desc(schema.leases.startedAt))
      .limit(20);
    return rows.map((r) => ({ runShortId: r.shortId, loop: `${r.loop} v${r.version}`, startedAt: r.lease.startedAt, endedAt: r.lease.endedAt, endReason: r.lease.endReason }));
  }

  async list() {
    const rows = await this.deps.db.select().from(schema.environments).orderBy(schema.environments.name);
    const leases = await this.deps.db.select().from(schema.leases).where(isNull(schema.leases.endedAt));
    const queued = await this.deps.db.select({ environmentId: schema.deployRequests.environmentId }).from(schema.deployRequests).where(eq(schema.deployRequests.state, "queued"));
    return rows.map((e) => ({
      id: e.id,
      name: e.name,
      state: e.state,
      pendingChange: Boolean(e.pendingDefinition),
      holder: leases.find((l) => l.environmentId === e.id)?.runId ?? null,
      queueLength: queued.filter((q) => q.environmentId === e.id).length,
    }));
  }

  /** The Environment page: every Member sees it; Admins also get the definition. */
  async view(id: string, admin: boolean) {
    const env = await this.load(id);
    const ports = await this.deps.db.select().from(schema.portLeases).where(and(eq(schema.portLeases.ownerKind, "env"), eq(schema.portLeases.ownerId, id))).orderBy(schema.portLeases.name);
    const loops = await this.deps.db
      .select({ id: schema.loops.id, name: schema.loops.name })
      .from(schema.environmentLoops)
      .innerJoin(schema.loops, eq(schema.loops.id, schema.environmentLoops.loopId))
      .where(eq(schema.environmentLoops.environmentId, id))
      .orderBy(desc(schema.loops.name));
    return {
      environment: {
        id: env.id,
        name: env.name,
        state: env.state,
        pendingChange: Boolean(env.pendingDefinition),
        lastError: env.lastError,
        deployedAt: env.deployedAt,
        ports: ports.map((p) => ({ name: p.name, hostPort: p.port })),
        allowList: loops,
        holder: await this.holderView(id),
        queue: await this.queueView(id),
        recentLeases: await this.recentLeases(id),
        maintenance: env.maintenance,
        repairs: (await this.deps.db.select().from(schema.envRepairs).where(eq(schema.envRepairs.environmentId, id)).orderBy(desc(schema.envRepairs.at)).limit(20)).map((r) => ({ outcome: r.outcome, detail: r.detail, runId: r.runId, at: r.at })),
        lastLog: admin ? env.lastLog : null,
        definition: admin ? { name: env.name, ...(env.pendingDefinition ?? env.definition) } : null,
      },
    };
  }
}
