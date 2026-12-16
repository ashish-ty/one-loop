import type Docker from "dockerode";
import {
  localRepoPath,
  startContainerSchema,
  type Commit,
  type ComposeParsed,
  type ComposeResult,
  type ContainerState,
  type DiskReport,
  type Exec,
  type ExecResult,
  type GitOpParsed,
  type GitOpResult,
  type InspectLocalRepoResult,
  type Owner,
  type RemovedContainer,
  type RunOnceResult,
  type StartContainerParsed,
} from "@one-loop/protocol";
import { COMPOSE_IMAGE, ComposeRunner } from "./compose.js";
import { buildCreateOptions, LABEL, type HostBind, type TemplateContext } from "./template.js";

export class NotFoundError extends Error {}

const MAX_LOG_BYTES = 2 * 1024 * 1024;

function demux(buf: Buffer): string {
  // Docker multiplexes stdout and stderr with 8-byte frame headers when there is no TTY.
  const out: Buffer[] = [];
  let i = 0;
  while (i + 8 <= buf.length) {
    const size = buf.readUInt32BE(i + 4);
    if (buf[i]! > 2 || buf[i + 1] !== 0) return buf.toString("utf8");
    out.push(buf.subarray(i + 8, i + 8 + size));
    i += 8 + size;
  }
  return Buffer.concat(out).toString("utf8");
}

const ownerKey = (o: Owner) => `${o.kind}:${o.id}`;

/** Docker operations behind the launcher's typed verbs. Acts only on objects labelled with this Instance. */
export class Launcher {
  private readonly compose: ComposeRunner;

  constructor(
    private readonly docker: Docker,
    private readonly ctx: TemplateContext & { runBaseImage?: string; composeImage?: string },
  ) {
    this.compose = new ComposeRunner(docker, ctx, ctx.composeImage);
  }

  /** Builds and starts an Environment's Compose project, after checking its file (ADR 0011). */
  composeUp(job: ComposeParsed): Promise<ComposeResult> {
    if (job.owner.kind !== "env") throw new Error("only Environments run Compose projects");
    return this.compose.up(job);
  }

  composeDown(job: Pick<ComposeParsed, "owner" | "project" | "volume">): Promise<ComposeResult> {
    if (job.owner.kind !== "env") throw new Error("only Environments run Compose projects");
    return this.compose.down(job);
  }

  private labels(owner: Owner, role?: string): Record<string, string> {
    return { [LABEL.instance]: this.ctx.instanceId, [LABEL.ownerKind]: owner.kind, [LABEL.ownerId]: owner.id, ...(role ? { [LABEL.role]: role } : {}) };
  }

  private async ours(id: string): Promise<Docker.ContainerInspectInfo> {
    try {
      const info = await this.docker.getContainer(id).inspect();
      if (info.Config.Labels?.[LABEL.instance] !== this.ctx.instanceId) throw new NotFoundError(`no one-loop container ${id}`);
      return info;
    } catch (error) {
      if (error instanceof NotFoundError) throw error;
      if ((error as { statusCode?: number }).statusCode === 404) throw new NotFoundError(`no container ${id}`);
      throw error;
    }
  }

  private async ensureImage(image: string): Promise<void> {
    try {
      await this.docker.getImage(image).inspect();
      return;
    } catch {
      // not present locally: pull it
    }
    const stream = await this.docker.pull(image);
    await new Promise<void>((resolve, reject) => this.docker.modem.followProgress(stream, (err) => (err ? reject(err) : resolve())));
  }

  async ensureNetwork(name: string, owner: Owner): Promise<void> {
    const existing = await this.docker.listNetworks({ filters: { name: [name] } });
    if (existing.some((n) => n.Name === name)) return;
    await this.docker.createNetwork({ Name: name, Driver: "bridge", Labels: this.labels(owner), CheckDuplicate: true });
  }

  async removeNetwork(name: string): Promise<void> {
    const [net] = (await this.docker.listNetworks({ filters: { name: [name], label: [`${LABEL.instance}=${this.ctx.instanceId}`] } })).filter((n) => n.Name === name);
    if (net) await this.docker.getNetwork(net.Id).remove().catch(() => undefined);
  }

  async connectNetwork(name: string, containerId: string, aliases: string[] = []): Promise<void> {
    await this.ours(containerId);
    await this.docker.getNetwork(name).connect({ Container: containerId, EndpointConfig: { Aliases: aliases } });
  }

  async disconnectNetwork(name: string, containerId: string): Promise<void> {
    await this.ours(containerId);
    await this.docker.getNetwork(name).disconnect({ Container: containerId, Force: true }).catch(() => undefined);
  }

  async ensureVolume(name: string, owner: Owner): Promise<void> {
    try {
      await this.docker.getVolume(name).inspect();
    } catch {
      await this.docker.createVolume({ Name: name, Labels: this.labels(owner) });
    }
  }

  async removeVolume(name: string): Promise<void> {
    try {
      const info = await this.docker.getVolume(name).inspect();
      if (info.Labels?.[LABEL.instance] !== this.ctx.instanceId) return;
      await this.docker.getVolume(name).remove();
    } catch {
      // already gone
    }
  }

  async listVolumes(owner?: Owner): Promise<Array<{ name: string; owner: Owner; createdAt: string }>> {
    const label = [`${LABEL.instance}=${this.ctx.instanceId}`];
    if (owner) label.push(`${LABEL.ownerKind}=${owner.kind}`, `${LABEL.ownerId}=${owner.id}`);
    const res = await this.docker.listVolumes({ filters: { label } });
    return (res.Volumes ?? []).map((v) => ({
      name: v.Name,
      owner: { kind: v.Labels?.[LABEL.ownerKind] as Owner["kind"], id: v.Labels?.[LABEL.ownerId] ?? "" },
      createdAt: (v as unknown as { CreatedAt?: string }).CreatedAt ?? "",
    }));
  }

  /**
   * How full the disk Docker writes to is, read by `df` in a throwaway container whose root sits
   * on it (the launcher's own filesystem may not). Volume sizes come from Docker's disk usage,
   * which is slow, so only when asked.
   */
  async disk(volumes: boolean): Promise<DiskReport> {
    const { totalBytes, usedBytes } = await this.dockerDisk();
    const usedPct = totalBytes ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
    if (!volumes) return { totalBytes, usedBytes, usedPct, volumes: null };
    type DfVolume = { Name: string; Labels?: Record<string, string> | null; UsageData?: { Size?: number } | null };
    // Volumes only: sizing images too is slower and can trip over Docker's own snapshot store.
    const dfWith = this.docker.df.bind(this.docker) as unknown as (opts: { type: string[] }) => Promise<unknown>;
    const df = (await dfWith({ type: ["volume"] }).catch(async () => ({ Volumes: (await this.docker.listVolumes()).Volumes ?? [] }))) as { Volumes?: DfVolume[] };
    const ours = (df.Volumes ?? []).filter((v) => v.Labels?.[LABEL.instance] === this.ctx.instanceId);
    return {
      totalBytes,
      usedBytes,
      usedPct,
      volumes: ours.map((v) => ({ name: v.Name, owner: { kind: v.Labels?.[LABEL.ownerKind] as Owner["kind"], id: v.Labels?.[LABEL.ownerId] ?? "" }, sizeBytes: v.UsageData?.Size != null && v.UsageData.Size >= 0 ? v.UsageData.Size : null })),
    };
  }

  private async dockerDisk(): Promise<{ totalBytes: number; usedBytes: number }> {
    await this.ensureImage(COMPOSE_IMAGE);
    const container = await this.docker.createContainer({
      Image: COMPOSE_IMAGE,
      Entrypoint: ["df", "-Pk", "/"],
      Labels: { [LABEL.instance]: this.ctx.instanceId, [LABEL.role]: "disk-probe" },
      HostConfig: { CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], NetworkMode: "none", ReadonlyRootfs: true, Memory: 64 * 1024 * 1024 },
    });
    try {
      await container.start();
      await container.wait();
      const out = demux((await container.logs({ stdout: true, stderr: true })) as unknown as Buffer);
      // Filesystem 1024-blocks Used Available Capacity Mounted-on
      const cols = out.trim().split("\n").pop()?.trim().split(/\s+/) ?? [];
      const used = Number(cols[2]) * 1024;
      const avail = Number(cols[3]) * 1024;
      if (!Number.isFinite(used) || !Number.isFinite(avail)) throw new Error(`couldn't read df: ${out.slice(0, 200)}`);
      // As df counts it: blocks reserved for root are neither used nor available.
      return { totalBytes: used + avail, usedBytes: used };
    } finally {
      await container.remove({ force: true }).catch(() => undefined);
    }
  }

  /** `binds` is never reachable from the socket's start verb: only git() passes it, for local repos. */
  async start(spec: StartContainerParsed, binds: HostBind[] = []): Promise<{ id: string }> {
    await this.ensureImage(spec.image);
    if (spec.network) await this.ensureNetwork(spec.network, spec.owner);
    for (const v of spec.volumes) await this.ensureVolume(v.name, spec.owner);
    const container = await this.docker.createContainer(buildCreateOptions(spec, this.ctx, binds));
    await container.start();
    return { id: container.id };
  }

  async stop(id: string, timeoutSec = 10): Promise<void> {
    const info = await this.ours(id);
    if (info.State.Running) await this.docker.getContainer(id).stop({ t: timeoutSec }).catch(() => undefined);
  }

  async inspect(id: string): Promise<ContainerState> {
    return this.toState(await this.ours(id));
  }

  private toState(info: Docker.ContainerInspectInfo): ContainerState {
    const l = info.Config.Labels ?? {};
    return {
      id: info.Id,
      owner: { kind: l[LABEL.ownerKind] as Owner["kind"], id: l[LABEL.ownerId] ?? "" },
      role: l[LABEL.role] ?? "",
      running: info.State.Running,
      exitCode: info.State.Running ? null : info.State.ExitCode,
      oomKilled: info.State.OOMKilled,
      createdAt: info.Created,
    };
  }

  async logs(id: string, tail = 2000): Promise<string> {
    await this.ours(id);
    const buf = (await this.docker.getContainer(id).logs({ stdout: true, stderr: true, tail, follow: false })) as unknown as Buffer;
    const text = demux(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf)));
    return text.length > MAX_LOG_BYTES ? text.slice(-MAX_LOG_BYTES) : text;
  }

  /** Collects exit code, OOM status and logs, then removes. Never `--rm`. */
  async remove(id: string): Promise<RemovedContainer> {
    const info = await this.ours(id);
    if (info.State.Running) await this.docker.getContainer(id).stop({ t: 10 }).catch(() => undefined);
    const after = await this.docker.getContainer(id).inspect();
    const logs = await this.logs(id);
    await this.docker.getContainer(id).remove({ force: true, v: false });
    return { exitCode: after.State.ExitCode, oomKilled: after.State.OOMKilled, logs };
  }

  async list(owner?: Owner): Promise<ContainerState[]> {
    const label = [`${LABEL.instance}=${this.ctx.instanceId}`];
    if (owner) label.push(`${LABEL.ownerKind}=${owner.kind}`, `${LABEL.ownerId}=${owner.id}`);
    const items = await this.docker.listContainers({ all: true, filters: { label } });
    return items.map((c) => ({
      id: c.Id,
      owner: { kind: c.Labels[LABEL.ownerKind] as Owner["kind"], id: c.Labels[LABEL.ownerId] ?? "" },
      role: c.Labels[LABEL.role] ?? "",
      running: c.State === "running",
      exitCode: null,
      oomKilled: false,
      createdAt: new Date(c.Created * 1000).toISOString(),
    }));
  }

  /** Starts a one-shot container, waits for it (with a timeout), and removes it after collecting its result. */
  async runOnce(spec: StartContainerParsed & { timeoutSec: number }, binds: HostBind[] = []): Promise<RunOnceResult> {
    const { id } = await this.start(spec, binds);
    const container = this.docker.getContainer(id);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void container.kill().catch(() => undefined);
    }, spec.timeoutSec * 1000);
    try {
      await container.wait();
    } finally {
      clearTimeout(timer);
    }
    const removed = await this.remove(id);
    return { ...removed, timedOut };
  }

  /** Runs a command in a running one-loop container, as a non-root user, with an exec-only env. */
  async exec(spec: Required<Pick<Exec, "id" | "cmd" | "env" | "user" | "timeoutSec">> & Pick<Exec, "workdir">): Promise<ExecResult> {
    const info = await this.ours(spec.id);
    if (!info.State.Running) throw new NotFoundError(`container ${spec.id} isn't running`);
    const container = this.docker.getContainer(spec.id);
    const exec = await container.exec({
      Cmd: spec.cmd,
      Env: Object.entries(spec.env).map(([k, v]) => `${k}=${v}`),
      User: spec.user,
      WorkingDir: spec.workdir,
      Privileged: false,
      AttachStdout: true,
      AttachStderr: true,
    });
    const stream = await exec.start({ hijack: false, stdin: false });
    const chunks: Buffer[] = [];
    let timedOut = false;
    const done = new Promise<void>((resolve) => {
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => resolve());
      stream.on("close", () => resolve());
      stream.on("error", () => resolve());
    });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve();
      }, spec.timeoutSec * 1000);
    });
    await Promise.race([done, timeout]);
    clearTimeout(timer);
    if (timedOut) {
      // Exec processes can't be killed through the API; kill it by its pid from a second exec.
      const pid = (await exec.inspect()).Pid;
      if (pid) {
        const killer = await container.exec({ Cmd: ["kill", "-9", String(pid)], User: spec.user, Privileged: false }).catch(() => null);
        await killer?.start({ Detach: true }).catch(() => undefined);
      }
      stream.destroy();
    }
    const out = demux(Buffer.concat(chunks));
    const exitCode = timedOut ? null : ((await exec.inspect()).ExitCode ?? null);
    return { exitCode, timedOut, output: out.length > MAX_LOG_BYTES ? out.slice(-MAX_LOG_BYTES) : out };
  }

  /** Commits a one-loop container as a Snapshot image. Tmpfs mounts and exec env are never included. */
  async commit(spec: Required<Pick<Commit, "id" | "tag" | "workdir" | "labels">>): Promise<{ imageId: string }> {
    await this.ours(spec.id);
    const [repo, tag] = spec.tag.split(":");
    const res = (await this.docker.getContainer(spec.id).commit({
      repo,
      tag,
      pause: true,
      changes: [`WORKDIR ${spec.workdir}`, "USER 1000:1000", ...Object.entries({ ...spec.labels, [LABEL.instance]: this.ctx.instanceId }).map(([k, v]) => `LABEL ${k}=${JSON.stringify(v)}`)],
    })) as { Id: string };
    return { imageId: res.Id };
  }

  async removeImage(tag: string): Promise<void> {
    let labels: Record<string, string> | undefined;
    try {
      labels = (await this.docker.getImage(tag).inspect()).Config.Labels ?? {};
    } catch {
      return; // already gone
    }
    if (labels[LABEL.instance] !== this.ctx.instanceId) throw new NotFoundError(`no one-loop image ${tag}`);
    await this.docker.getImage(tag).remove({ force: true });
  }

  async imageExists(tag: string): Promise<boolean> {
    try {
      await this.docker.getImage(tag).inspect();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Runs the git helper from run-base. The token lives only in that one-shot container's own
   * environment: the helper unsets it after reading, and the container is removed straight after.
   */
  async git(op: GitOpParsed): Promise<GitOpResult> {
    if (!this.ctx.runBaseImage) throw new Error("the launcher has no run-base image configured");
    const spec = startContainerSchema.parse({
      owner: op.owner,
      role: "git",
      image: this.ctx.runBaseImage,
      entrypoint: ["/opt/one-loop/git-helper.sh"],
      cmd: [op.op],
      env: {
        GIT_HELPER_SPEC: JSON.stringify({ repos: op.repos, identity: op.identity ?? null }),
        GIT_HELPER_CREDENTIAL: `${op.credential.username} ${op.credential.token}`,
      },
      limits: { cpus: 1, memoryMb: 1024 },
      volumes: [{ name: op.volume, mountPath: "/workspace" }],
      network: op.network,
      hostGateway: op.hostGateway,
    });
    // A local repo is mounted at its own path; only a push may write to it (ADR 0032).
    const binds = [...new Set(op.repos.map((r) => localRepoPath(r.url)).filter((p): p is string => p !== null))].map((path) => ({ path, readOnly: op.op !== "push" }));
    const result = await this.runOnce({ ...spec, timeoutSec: op.timeoutSec }, binds);
    const scrub = (text: string) => [op.credential.token, Buffer.from(`${op.credential.username}:${op.credential.token}`).toString("base64")].reduce((t, secret) => t.split(secret).join("[redacted]"), text);
    return { ok: result.exitCode === 0 && !result.timedOut, exitCode: result.exitCode, timedOut: result.timedOut, logs: scrub(result.logs) };
  }

  /** Whether a host path is a git repo one-loop can mount, and its default branch. Read-only, no network. */
  async inspectLocalRepo(path: string): Promise<InspectLocalRepoResult> {
    if (!this.ctx.runBaseImage) throw new Error("the launcher has no run-base image configured");
    const spec = startContainerSchema.parse({
      owner: { kind: "git", id: "inspect-local" },
      role: "git",
      image: this.ctx.runBaseImage,
      entrypoint: ["/opt/one-loop/git-helper.sh"],
      cmd: ["inspect"],
      env: { GIT_HELPER_SPEC: JSON.stringify({ path }) },
      limits: { cpus: 0.5, memoryMb: 256 },
    });
    let result: RunOnceResult;
    let timer: NodeJS.Timeout | undefined;
    // Docker Desktop can stall a bind mount forever, e.g. behind a macOS file-access prompt.
    const stalled = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new MountStalledError()), INSPECT_MOUNT_TIMEOUT_MS);
    });
    try {
      result = await Promise.race([this.runOnce({ ...spec, timeoutSec: 60 }, [{ path, readOnly: true }]), stalled]);
    } catch (error) {
      return { ok: false, defaultBranch: null, problem: bindProblem(path, error) };
    } finally {
      clearTimeout(timer);
    }
    const last = result.logs.trim().split("\n").at(-1) ?? "";
    const branch = /^OK (\S+)$/.exec(last)?.[1];
    if (result.exitCode === 0 && branch) return { ok: true, defaultBranch: branch, problem: null };
    return { ok: false, defaultBranch: null, problem: /^PROBLEM (.+)$/.exec(last)?.[1] ?? `couldn't inspect ${path}: ${last.slice(0, 200)}` };
  }

  /** Removes every labelled container and network whose owner the app no longer knows as live. Volumes follow retention. */
  async reconcile(liveOwners: Owner[], minAgeSec = 0): Promise<{ removedContainers: number; removedNetworks: number }> {
    const live = new Set(liveOwners.map(ownerKey));
    const cutoff = Date.now() - minAgeSec * 1000;
    let removedContainers = 0;
    const containers = await this.list();
    for (const c of containers) {
      if (live.has(ownerKey(c.owner)) || new Date(c.createdAt).getTime() > cutoff) continue;
      await this.docker.getContainer(c.id).remove({ force: true }).catch(() => undefined);
      removedContainers++;
    }
    let removedNetworks = 0;
    const nets = await this.docker.listNetworks({ filters: { label: [`${LABEL.instance}=${this.ctx.instanceId}`] } });
    for (const n of nets) {
      const owner = { kind: n.Labels?.[LABEL.ownerKind] as Owner["kind"], id: n.Labels?.[LABEL.ownerId] ?? "" };
      if (live.has(ownerKey(owner)) || new Date(n.Created).getTime() > cutoff) continue;
      await this.docker.getNetwork(n.Id).remove().then(() => removedNetworks++).catch(() => undefined);
    }
    return { removedContainers, removedNetworks };
  }

  /** Backstop: stopped one-loop containers older than a day go, whatever the app thinks. */
  async prune(): Promise<number> {
    const res = await this.docker.pruneContainers({ filters: { label: [`${LABEL.instance}=${this.ctx.instanceId}`], until: ["24h"] } });
    return res.ContainersDeleted?.length ?? 0;
  }
}

const INSPECT_MOUNT_TIMEOUT_MS = 30_000;

class MountStalledError extends Error {}

/** Docker's refusal to mount a host path, in words an Admin can act on. */
function bindProblem(path: string, error: unknown): string {
  if (error instanceof MountStalledError) return `Docker didn't mount ${path} within 30 seconds. On a Mac, check for a file-access prompt and Docker Desktop's file sharing, then try again.`;
  const message = error instanceof Error ? error.message : String(error);
  if (/does not exist|no such file/i.test(message)) return `${path} doesn't exist on the host.`;
  if (/mounts denied|not shared|is not known to docker/i.test(message)) return `${path} isn't shared with Docker. On Docker Desktop, add it under Settings → Resources → File sharing.`;
  throw error;
}
