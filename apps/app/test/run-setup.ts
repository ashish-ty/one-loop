import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

/** What GET /api/runs/:id returns, loosely typed for tests. */
export interface RunView {
  run: { state: string; reason: string | null; outputs: Record<string, unknown>; errorMessage: string | null; [k: string]: unknown };
  openItem: { id: string; kind: string; payload: Record<string, unknown> } | null;
  passes: Array<{ id: string; stepId: string; number: number; state: string; sessionId: string | null; proofs: Array<{ kind: string; ok: boolean; output: string; reasons: string[] }> }>;
  [k: string]: unknown;
}

/** A Harness with a launcher, a connected GitHub repo, a Workspace with a good Snapshot, and engine workers running. */
export interface RunWorld {
  h: Harness;
  admin: Session;
  builder: Session;
  owner: Session;
  wsId: string;
  createLoop(name: string, def: Record<string, unknown>): Promise<string>;
  raise(loopId: string, requestText: string, as?: Session): Promise<string>;
  waitFor(runId: string, states: string[], timeoutMs?: number): Promise<RunView>;
  stop(): Promise<void>;
}

/** A developer's own repo on this machine, with a README on main, as one-loop would find it (ADR 0032). */
export function makeLocalRepo(): string {
  // Docker Desktop shares the macOS temp dir under its real /private path.
  const path = join(realpathSync(mkdtempSync(join(tmpdir(), "local-repo-"))), "app");
  mkdirSync(path);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Dev", "-c", "user.email=dev@example.com", ...args], { cwd: path });
  git("init", "-q", "-b", "main");
  writeFileSync(join(path, "README.md"), "hello\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return path;
}

export const fakeScript = (actions: unknown[]) => "Do the request.\n```fake-agent\n" + JSON.stringify(actions) + "\n```";

export async function startRunWorld(opts: { repo?: string; checkCommand?: string | null; startSteps?: string[]; services?: unknown[]; setupSecrets?: Record<string, string>; runSecrets?: Record<string, string>; cpus?: number; ports?: Array<{ name: string; port: number }>; host?: "github" | "gitlab" | "local"; ownerAccess?: number } = {}): Promise<RunWorld> {
  const h = await startHarness({}, { launcher: true, listen: true });
  const host = opts.host ?? "github";
  const repo = opts.repo ?? "acme/world";
  if (host === "gitlab") h.fake.gitlab.addRepo({ fullPath: repo, defaultBranch: "main", members: { "gl-world-admin": 40, "world-owner": opts.ownerAccess ?? 30 } });
  else if (host === "github") h.fake.github.addRepo({ fullPath: repo, defaultBranch: "main" });
  const admin = host === "gitlab" ? await h.member("gl-world-admin", "admin", "gitlab") : await h.login("github", "first-admin");
  const builder = await h.member("world-builder", "builder");
  const owner = await h.member("world-owner", "contributor", host === "local" ? "github" : host);
  await h.pool.query("insert into instance_settings (id, run_cpus, run_memory_mb) values (1, 4, 8192) on conflict (id) do update set run_cpus = 4, run_memory_mb = 8192");
  let repoId: string;
  if (host === "local") {
    const res = await h.app.inject({ method: "POST", url: "/api/admin/repositories/local", ...as(admin), payload: { path: makeLocalRepo() } });
    expect(res.statusCode, res.body).toBe(201);
    repoId = res.json().repository.id;
  } else {
    const avail = (await h.app.inject({ method: "GET", url: `/api/admin/repositories/available?host=${host}`, ...as(admin) })).json().repositories as Array<{ externalId: string; fullPath: string }>;
    repoId = (await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(admin), payload: { host, externalId: avail.find((r) => r.fullPath === repo)!.externalId } })).json().repository.id;
  }
  const ws = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: { name: "world", repositories: [{ repositoryId: repoId, dir: "app" }], startSteps: opts.startSteps ?? [], services: opts.services ?? [], ports: opts.ports ?? [], cpus: opts.cpus ?? 1, memoryMb: 1024, diskGb: 10, checkCommand: opts.checkCommand === undefined ? "test -f README.md" : opts.checkCommand } });
  expect(ws.statusCode, ws.body).toBe(201);
  const wsId = ws.json().id as string;
  for (const [scope, secrets] of [["setup", opts.setupSecrets], ["run", opts.runSecrets]] as const) {
    for (const [name, value] of Object.entries(secrets ?? {})) await h.app.inject({ method: "PUT", url: `/api/workspaces/${wsId}/secrets/${scope}/${name}`, ...as(builder), payload: { value } });
  }
  const snap = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}`, ...as(builder) })).json().workspace.snapshot.latest.id;
  const built = await h.deps.snapshots.build(snap);
  if (built !== "good") throw new Error(`Snapshot ${built}:\n${(await h.pool.query("select build_log, proving_log from snapshots where id = $1", [snap])).rows.map((r) => `${r.build_log}\n${r.proving_log}`).join("")}`);
  await h.deps.engine.startWorkers();
  h.deps.queue.start(300);

  return {
    h,
    admin,
    builder,
    owner,
    wsId,
    async createLoop(name, def) {
      const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(builder), payload: { home: "catalog", definition: { name, harness: "fake", inputs: [{ name: "request", type: "string", required: true }], ...def } } });
      expect(res.statusCode, res.body).toBe(201);
      return res.json().id;
    },
    async raise(loopId, requestText, who = owner) {
      const res = await h.app.inject({ method: "POST", url: "/api/runs", ...as(who), payload: { loopId, workspaceId: wsId, requestText } });
      expect(res.statusCode, res.body).toBe(201);
      return res.json().id;
    },
    async waitFor(runId, states, timeoutMs = 180_000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const res = (await h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(owner) })).json() as RunView;
        if (states.includes(res.run.state)) return res;
        if (Date.now() > deadline) throw new Error(`Run still ${res.run.state} (${res.run.reason ?? ""}): ${res.run.errorMessage ?? ""}`);
        await new Promise((r) => setTimeout(r, 300));
      }
    },
    stop: async () => {
      h.deps.queue.stop();
      await h.stop();
    },
  };
}
