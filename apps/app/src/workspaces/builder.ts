import { and, desc, eq, isNull, ne, schema, sql } from "@one-loop/db";
import type { GitCredential, RepoRef } from "@one-loop/git-providers";
import type { AppDeps } from "../context.js";
import { redact } from "../redact.js";
import { secretEnv, stepsCmd, stepsScript } from "./scripts.js";
import { splitLimits, startServices } from "./services.js";

type SnapshotRow = typeof schema.snapshots.$inferSelect;
type Station = "clone" | "setup" | "start" | "check" | "image";

const SETUP_TIMEOUT_SEC = 3600;
const START_TIMEOUT_SEC = 900;
const CHECK_TIMEOUT_SEC = 1800;

class StationFailed extends Error {
  constructor(readonly station: Station) {
    super(station);
  }
}

export function workdirFor(dirs: string[]): string {
  return dirs.length === 1 ? `/workspace/${dirs[0]}` : "/workspace";
}

/** Snapshot ids an unfinished Run started from; filled in once Runs exist. */
export type PinnedSnapshots = (workspaceId: string) => Promise<string[]>;

/**
 * Builds Snapshots: clone each repo with a build credential, run setup steps with
 * Setup secrets in tmpfs, commit the image, then prove it with start steps and the
 * Check command. `good` only if every station passes.
 */
export class SnapshotBuilder {
  pinned: PinnedSnapshots = async () => [];

  constructor(private readonly deps: AppDeps) {}

  /** Records a building Snapshot and queues its build. */
  async enqueue(workspaceId: string, trigger: "save" | "rebuild" | "nightly" | "run_base"): Promise<string> {
    const [ws] = await this.deps.db.select().from(schema.workspaces).where(eq(schema.workspaces.id, workspaceId));
    if (!ws) throw new Error(`no Workspace ${workspaceId}`);
    const id = crypto.randomUUID();
    await this.deps.db.insert(schema.snapshots).values({
      id,
      workspaceId,
      definitionHash: ws.definitionHash,
      runBaseVersion: this.deps.config.runBaseImage,
      trigger,
      imageTag: `one-loop-snapshot/${workspaceId}:${id}`,
    });
    // Builds go through admission one at a time, behind Runs; the Run queue sends the job.
    this.deps.queue?.kick();
    return id;
  }

  private async append(snapshotId: string, field: "buildLog" | "provingLog", text: string, secrets: string[]): Promise<void> {
    if (!text) return;
    const column = field === "buildLog" ? schema.snapshots.buildLog : schema.snapshots.provingLog;
    await this.deps.db
      .update(schema.snapshots)
      .set({ [field]: sql`${column} || ${redact(text, secrets)}` })
      .where(eq(schema.snapshots.id, snapshotId));
  }

  private async buildCredential(repo: typeof schema.repositories.$inferSelect): Promise<GitCredential> {
    const ref: RepoRef = { host: repo.host, externalId: repo.externalId, fullPath: repo.fullPath, defaultBranch: repo.defaultBranch, canPush: true, cloneUrl: repo.cloneUrl };
    const provider = this.deps.providers[repo.host];
    if (!provider) throw new Error(`${repo.host} isn't configured`);
    const repoCredential = (await this.deps.repoCredentials.forBuild(repo.id)) ?? undefined;
    return provider.mintBuildCredential({ repo: ref, repoCredential });
  }

  async build(snapshotId: string): Promise<SnapshotRow["state"]> {
    const { db, launcher } = this.deps;
    const [snap] = await db.select().from(schema.snapshots).where(eq(schema.snapshots.id, snapshotId));
    if (!snap || snap.state !== "building") return snap?.state ?? "failed";
    const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, snap.workspaceId));
    if (!ws) return "failed";
    const repos = await db
      .select({ r: schema.repositories, dir: schema.workspaceRepositories.dir })
      .from(schema.workspaceRepositories)
      .innerJoin(schema.repositories, eq(schema.repositories.id, schema.workspaceRepositories.repositoryId))
      .where(eq(schema.workspaceRepositories.workspaceId, ws.id))
      .orderBy(schema.workspaceRepositories.position);
    const setupSecrets = await this.deps.secrets.revealAll("setup_secret", ws.id);
    const runSecrets = await this.deps.secrets.revealAll("run_secret", ws.id);
    const known = [...setupSecrets, ...runSecrets].map((s) => s.value);
    const owner = { kind: "build" as const, id: snapshotId };
    const volume = `ol-build-${snapshotId}`;
    const network = `ol-build-${snapshotId}`;
    const proveNet = `ol-prove-${snapshotId}`;
    const workdir = workdirFor(repos.map((r) => r.dir));
    const limits = { cpus: ws.cpus, memoryMb: ws.memoryMb, diskGb: ws.diskGb };
    const log = (t: string) => this.append(snapshotId, "buildLog", t, known);
    const proveLog = (t: string) => this.append(snapshotId, "provingLog", t, known);
    let setupId: string | undefined;
    let proveId: string | undefined;
    let imageMade = false;

    try {
      // 1. Clone each repository at its default branch, with a build credential (ADR 0029).
      for (const { r, dir } of repos) {
        await log(`==> [clone] ${r.fullPath} at ${r.defaultBranch}\n`);
        let cred: GitCredential;
        try {
          cred = await this.buildCredential(r);
        } catch (error) {
          await log(`${(error as Error).message}\n`);
          throw new StationFailed("clone");
        }
        const res = await launcher.git({ owner, op: "clone", volume, network, hostGateway: true, repos: [{ url: r.cloneUrl, dir, base: r.defaultBranch }], credential: { username: cred.gitUsername, token: cred.token } });
        await cred.revoke().catch(() => undefined);
        await this.append(snapshotId, "buildLog", res.logs, [...known, cred.token]);
        if (!res.ok) throw new StationFailed("clone");
      }

      // 2. Setup steps on top of run-base, Setup secrets as tmpfs files that never reach the image.
      setupId = (
        await launcher.start({
          owner,
          role: "setup",
          image: this.deps.config.runBaseImage,
          cmd: ["sleep", "infinity"],
          limits,
          volumes: [{ name: volume, mountPath: "/src", readOnly: true }],
          tmpfs: [{ mountPath: "/run/one-loop/secrets", sizeMb: 8 }],
          network,
          hostGateway: true,
        })
      ).id;
      const copy = await launcher.exec({ id: setupId, cmd: ["bash", "-c", "cp -a /src/. /workspace/"] });
      if (copy.exitCode !== 0) {
        await log(copy.output);
        throw new StationFailed("setup");
      }
      if (ws.setupSteps.length) {
        const setup = await launcher.exec({
          id: setupId,
          cmd: ["bash", "-c", stepsScript("setup", ws.setupSteps, workdir, setupSecrets.map((s) => s.name))],
          env: secretEnv(setupSecrets),
          timeoutSec: SETUP_TIMEOUT_SEC,
        });
        await log(setup.output + (setup.timedOut ? "\n==> setup timed out\n" : ""));
        if (setup.exitCode !== 0) throw new StationFailed("setup");
      }
      await launcher.stop(setupId, 5);
      await launcher.commit({ id: setupId, tag: snap.imageTag, labels: { "one-loop.workspace": ws.id, "one-loop.snapshot": snapshotId } });
      imageMade = true;
      await log("==> [image] committed\n");

      // 3. Proving run on the default branch, with its Services up: start steps, then the Check command.
      const services = await startServices(this.deps, ws, { kind: "proving", id: snapshotId }, proveNet, `ol-prove-${snapshotId}`);
      await proveLog(services.logs);
      if (!services.healthy) throw new StationFailed("start");
      proveId = (
        await launcher.start({
          owner: { kind: "proving", id: snapshotId },
          role: "prove",
          image: snap.imageTag,
          cmd: ["sleep", "infinity"],
          limits: { ...splitLimits(ws), diskGb: ws.diskGb },
          tmpfs: [{ mountPath: "/run/one-loop/secrets", sizeMb: 8 }],
          network: proveNet,
          hostGateway: true,
        })
      ).id;
      if (ws.startSteps.length) {
        const start = await launcher.exec({ id: proveId, cmd: stepsCmd(stepsScript("start", ws.startSteps, workdir, setupSecrets.map((s) => s.name), { secretsAsEnv: false })), env: secretEnv(setupSecrets), timeoutSec: START_TIMEOUT_SEC });
        await proveLog(start.output);
        if (start.exitCode !== 0) throw new StationFailed("start");
      }
      if (ws.checkCommand) {
        const check = await launcher.exec({ id: proveId, cmd: stepsCmd(stepsScript("check", [ws.checkCommand], workdir, runSecrets.map((s) => s.name))), env: secretEnv(runSecrets), timeoutSec: CHECK_TIMEOUT_SEC });
        await proveLog(check.output);
        if (check.exitCode !== 0) throw new StationFailed("check");
      }
      await db.update(schema.snapshots).set({ state: "good", finishedAt: new Date() }).where(eq(schema.snapshots.id, snapshotId));
      return "good";
    } catch (error) {
      const station = error instanceof StationFailed ? error.station : "image";
      if (!(error instanceof StationFailed)) await log(`==> build error: ${(error as Error).message}\n`);
      await db.update(schema.snapshots).set({ state: "failed", failedStation: station, finishedAt: new Date() }).where(eq(schema.snapshots.id, snapshotId));
      if (imageMade) await launcher.removeImage(snap.imageTag).catch(() => undefined);
      return "failed";
    } finally {
      if (setupId) await launcher.remove(setupId).catch(() => undefined);
      for (const c of await launcher.list({ kind: "proving", id: snapshotId }).catch(() => [])) await launcher.remove(c.id).catch(() => undefined);
      for (const v of await launcher.listVolumes({ kind: "proving", id: snapshotId }).catch(() => [])) await launcher.removeVolume(v.name).catch(() => undefined);
      await launcher.removeVolume(volume).catch(() => undefined);
      await launcher.removeNetwork(network).catch(() => undefined);
      await launcher.removeNetwork(proveNet).catch(() => undefined);
      await this.prune(snap.workspaceId).catch((e: unknown) => console.error("snapshot prune failed", e));
      await this.deps.queue?.release("build", snapshotId).catch(() => undefined);
    }
  }

  /** Keeps the current Snapshot, the last good one, and any an unfinished Run started from. */
  async prune(workspaceId: string): Promise<number> {
    const { db } = this.deps;
    const all = await db.select().from(schema.snapshots).where(and(eq(schema.snapshots.workspaceId, workspaceId), isNull(schema.snapshots.prunedAt), ne(schema.snapshots.state, "building"))).orderBy(desc(schema.snapshots.createdAt));
    const keep = new Set<string>(await this.pinned(workspaceId));
    if (all[0]) keep.add(all[0].id);
    const lastGood = all.find((s) => s.state === "good");
    if (lastGood) keep.add(lastGood.id);
    let pruned = 0;
    for (const s of all) {
      if (keep.has(s.id)) continue;
      await this.deps.launcher.removeImage(s.imageTag).catch(() => undefined);
      await db.update(schema.snapshots).set({ prunedAt: new Date() }).where(eq(schema.snapshots.id, s.id));
      pruned++;
    }
    return pruned;
  }

  /** The Snapshot a new Run starts from: the Workspace's latest good one. */
  async currentGood(workspaceId: string): Promise<SnapshotRow | null> {
    const [row] = await this.deps.db
      .select()
      .from(schema.snapshots)
      .where(and(eq(schema.snapshots.workspaceId, workspaceId), eq(schema.snapshots.state, "good"), isNull(schema.snapshots.prunedAt)))
      .orderBy(desc(schema.snapshots.finishedAt))
      .limit(1);
    return row ?? null;
  }

  /** Queues a rebuild of every Workspace, e.g. nightly or after a run-base change. */
  async rebuildAll(trigger: "nightly" | "run_base"): Promise<number> {
    const rows = await this.deps.db.select({ id: schema.workspaces.id }).from(schema.workspaces);
    for (const w of rows) await this.enqueue(w.id, trigger);
    return rows.length;
  }

  /** Workspaces whose latest Snapshot was built on an older run-base. */
  async staleRunBase(): Promise<string[]> {
    const rows = await this.deps.db.execute<{ workspace_id: string; run_base_version: string }>(sql`
      select distinct on (workspace_id) workspace_id, run_base_version from snapshots order by workspace_id, created_at desc`);
    return rows.rows.filter((r) => r.run_base_version !== this.deps.config.runBaseImage).map((r) => r.workspace_id);
  }
}
