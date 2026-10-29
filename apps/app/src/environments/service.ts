import { and, desc, eq, inArray, schema } from "@one-loop/db";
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

  /** Deploys the Baseline: the pinned compose file, each built Repository at its Baseline, then the health check. */
  async deployBaseline(id: string): Promise<"baseline" | "failed"> {
    let env = await this.load(id);
    // A pending change applies at this reset.
    if (env.pendingDefinition) {
      [env] = (await this.deps.db.update(schema.environments).set({ definition: env.pendingDefinition, pendingDefinition: null }).where(eq(schema.environments.id, id)).returning()) as [EnvRow];
    }
    await this.deps.db.update(schema.environments).set({ state: "deploying", lastError: null }).where(eq(schema.environments.id, id));
    const def = env.definition;
    const names = envNames(id);
    const owner = envOwner(id);
    const secrets = await this.deps.secrets.revealAll("environment_secret", id);
    let out = "";
    const log = (t: string) => void (out += redact(t, secrets.map((s) => s.value)));
    const fail = async (message: string): Promise<"failed"> => {
      log(`==> ${message}\n`);
      await this.deps.db.update(schema.environments).set({ state: "failed", lastError: message, lastLog: out.slice(-LOG_LIMIT) }).where(eq(schema.environments.id, id));
      return "failed";
    };
    try {
      await this.deps.launcher.ensureNetwork(names.network, owner);
      await this.deps.launcher.composeDown({ owner, project: names.project, volume: names.source }).catch(() => undefined);
      await this.deps.launcher.removeVolume(names.source).catch(() => undefined);
      await this.deps.launcher.ensureVolume(names.source, owner);
      // The compose file only ever comes from the pinned ref, never a Run's checkout.
      if (!(await this.clone(env, def.composeRepositoryId, COMPOSE_DIR, def.composeRef, log))) return fail("Cloning the compose file's Repository failed.");
      for (const r of def.repositories) if (!(await this.clone(env, r.repositoryId, r.dir, r.baseline, log))) return fail(`Cloning ${r.dir} at its Baseline ${r.baseline} failed.`);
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
      await this.deps.db.update(schema.environments).set({ state: "baseline", deployedAt: new Date(), lastLog: out.slice(-LOG_LIMIT) }).where(eq(schema.environments.id, id));
      return "baseline";
    } catch (error) {
      return fail(`The deploy failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async list() {
    const rows = await this.deps.db.select().from(schema.environments).orderBy(schema.environments.name);
    return rows.map((e) => ({ id: e.id, name: e.name, state: e.state, pendingChange: Boolean(e.pendingDefinition), holder: null, queueLength: 0 }));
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
        holder: null,
        queue: [],
        lastLog: admin ? env.lastLog : null,
        definition: admin ? { name: env.name, ...(env.pendingDefinition ?? env.definition) } : null,
      },
    };
  }
}
