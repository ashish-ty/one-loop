import { request } from "node:http";
import type { Commit, ComposeResult, ComposeUp, ContainerState, DiskReport, Exec, ExecResult, GitOp, GitOpResult, InspectLocalRepo, InspectLocalRepoResult, Owner, Preflight, RemovedContainer, RunOnce, RunOnceResult, StartContainer } from "./launcher.js";

export class LauncherError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The app's side of the launcher's typed verbs, over HTTP on its unix socket. */
export class LauncherClient {
  constructor(private readonly socketPath: string) {}

  private call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        { socketPath: this.socketPath, path, method, headers: payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {} },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let data: Record<string, unknown> = {};
            try {
              data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
            } catch {
              data = { message: text };
            }
            if ((res.statusCode ?? 500) >= 400) {
              const issues = Array.isArray(data.issues) ? `: ${(data.issues as string[]).join("; ")}` : "";
              reject(new LauncherError(res.statusCode ?? 500, String(data.error ?? "error"), `${String(data.message ?? data.error ?? "launcher error")}${issues}`));
            } else resolve(data as T);
          });
        },
      );
      req.on("error", (e) => reject(new LauncherError(0, "unreachable", `launcher unreachable: ${e.message}`)));
      if (payload) req.write(payload);
      req.end();
    });
  }

  start(spec: StartContainer) {
    return this.call<{ id: string }>("POST", "/v1/containers/start", spec);
  }
  runOnce(spec: RunOnce) {
    return this.call<RunOnceResult>("POST", "/v1/containers/run-once", spec);
  }
  stop(id: string, timeoutSec?: number) {
    return this.call<object>("POST", "/v1/containers/stop", { id, timeoutSec });
  }
  remove(id: string) {
    return this.call<RemovedContainer>("POST", "/v1/containers/remove", { id });
  }
  inspect(id: string) {
    return this.call<ContainerState>("POST", "/v1/containers/inspect", { id });
  }
  logs(id: string) {
    return this.call<{ logs: string }>("POST", "/v1/containers/logs", { id });
  }
  list(owner?: Owner) {
    return this.call<ContainerState[]>("POST", "/v1/containers/list", owner ? { owner } : {});
  }
  ensureNetwork(name: string, owner: Owner) {
    return this.call<object>("POST", "/v1/networks/ensure", { name, owner });
  }
  removeNetwork(name: string) {
    return this.call<object>("POST", "/v1/networks/remove", { name });
  }
  connectNetwork(name: string, id: string, aliases: string[] = []) {
    return this.call<object>("POST", "/v1/networks/connect", { name, id, aliases });
  }
  disconnectNetwork(name: string, id: string) {
    return this.call<object>("POST", "/v1/networks/disconnect", { name, id });
  }
  ensureVolume(name: string, owner: Owner) {
    return this.call<object>("POST", "/v1/volumes/ensure", { name, owner });
  }
  removeVolume(name: string) {
    return this.call<object>("POST", "/v1/volumes/remove", { name });
  }
  listVolumes(owner?: Owner) {
    return this.call<Array<{ name: string; owner: Owner; createdAt: string }>>("POST", "/v1/volumes/list", owner ? { owner } : {});
  }
  reconcile(liveOwners: Owner[], minAgeSec?: number) {
    return this.call<{ removedContainers: number; removedNetworks: number }>("POST", "/v1/reconcile", { liveOwners, minAgeSec });
  }
  exec(spec: Exec) {
    return this.call<ExecResult>("POST", "/v1/containers/exec", spec);
  }
  commit(spec: Commit) {
    return this.call<{ imageId: string }>("POST", "/v1/images/commit", spec);
  }
  removeImage(tag: string) {
    return this.call<object>("POST", "/v1/images/remove", { tag });
  }
  imageExists(tag: string) {
    return this.call<{ exists: boolean }>("POST", "/v1/images/exists", { tag });
  }
  composeUp(job: ComposeUp) {
    return this.call<ComposeResult>("POST", "/v1/compose/up", job);
  }
  composeDown(job: { owner: Owner; project: string; volume: string }) {
    return this.call<ComposeResult>("POST", "/v1/compose/down", job);
  }
  git(op: GitOp) {
    return this.call<GitOpResult>("POST", "/v1/git", op);
  }
  inspectLocalRepo(req: InspectLocalRepo) {
    return this.call<InspectLocalRepoResult>("POST", "/v1/git/inspect-local", req);
  }
  disk(volumes = false) {
    return this.call<DiskReport>("POST", "/v1/disk", { volumes });
  }
  preflight() {
    return this.call<Preflight>("GET", "/v1/preflight");
  }
  health() {
    return this.call<{ ok: boolean }>("GET", "/v1/health");
  }
}
