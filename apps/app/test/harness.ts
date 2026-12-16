import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { runMigrations } from "@one-loop/db";
import { startFakeGitHost, type FakeGitHost } from "@one-loop/fake-git-host";
import { createGitHubProvider, createGitLabProvider, createLocalProvider, type GitHost, type GitProvider } from "@one-loop/git-providers";
import { buildTestRunBase, startPostgres, type TestPostgres } from "@one-loop/test-support";
import { parseInstallConfig, type InstallConfig } from "../src/config.js";
import type { AppDeps } from "../src/context.js";
import { createCipher } from "../src/crypto.js";
import { createDeps } from "../src/deps.js";
import { buildServer } from "../src/server.js";

export interface Session {
  cookie: string;
  csrf: string;
  memberId: string;
}

export interface Harness {
  app: FastifyInstance;
  fake: FakeGitHost;
  deps: AppDeps;
  pool: pg.Pool;
  /** Logs in through the fake host's OAuth flow; returns the raw callback response. */
  loginRaw(host: "github" | "gitlab", username: string): Promise<LightMyRequestResponse>;
  login(host: "github" | "gitlab", username: string): Promise<Session>;
  /** Seeds an accepted Member with a Role directly, then logs them in. */
  member(username: string, role: "contributor" | "builder" | "admin", host?: "github" | "gitlab"): Promise<Session>;
  /** Stops the app and starts a fresh one on the same database, launcher and port: an upgrade's restart. */
  restartApp(): Promise<void>;
  stop(): Promise<void>;
}

let userSeq = 5000;
const userIds = new Map<string, number>();
const idFor = (host: string, username: string) => {
  const key = `${host}:${username.toLowerCase()}`;
  if (!userIds.has(key)) userIds.set(key, userSeq++);
  return userIds.get(key)!;
};

export interface HarnessOptions {
  /** Runs an in-process launcher against host Docker, with run-base built. */
  launcher?: boolean;
  /** Listens on a real port (all interfaces), so Run containers can dial the gateway and proxy. */
  listen?: boolean;
  /** Real git-host providers in place of the fake host's (the live evals). */
  providers?: Partial<Record<GitHost, GitProvider>>;
}

async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  return new Promise((resolve) => {
    const srv = createServer();
    srv.listen(0, () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
  });
}

const RUN_BASE_TEST_IMAGE = "one-loop/run-base:test";

async function startLauncher(instanceId: string): Promise<{ socket: string; stop: () => Promise<void> }> {
  const { connectDocker, createLauncherServer, Launcher, runPreflight } = await import("@one-loop/launcher");
  buildTestRunBase();
  const docker = connectDocker();
  const launcher = new Launcher(docker, { instanceId, diskQuota: false, runBaseImage: RUN_BASE_TEST_IMAGE });
  const socket = join(mkdtempSync(join(tmpdir(), "launcher-")), "l.sock");
  const server = createLauncherServer(launcher, () => runPreflight(docker, { gvisorEnabled: false }));
  await new Promise<void>((r) => server.listen(socket, r));
  return {
    socket,
    stop: async () => {
      // Our labelled containers first (Compose helpers among them), so nothing starts more.
      await launcher.reconcile([], 0).catch(() => undefined);
      // Environments' Compose containers carry Compose's labels, not ours: find them by our networks.
      for (const n of await docker.listNetworks({ filters: { label: [`one-loop.instance=${instanceId}`] } })) {
        for (const c of await docker.listContainers({ all: true, filters: { network: [n.Name] } })) await docker.getContainer(c.Id).remove({ force: true }).catch(() => undefined);
        await docker.getNetwork(n.Id).remove().catch(() => undefined);
      }
      for (const v of await launcher.listVolumes()) await launcher.removeVolume(v.name);
      for (const img of await docker.listImages({ filters: { label: [`one-loop.instance=${instanceId}`] } })) await docker.getImage(img.Id).remove({ force: true }).catch(() => undefined);
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

export async function startHarness(overrides: Partial<InstallConfig> = {}, options: HarnessOptions = {}): Promise<Harness> {
  const db: TestPostgres = await startPostgres();
  const pool = new pg.Pool({ connectionString: db.url });
  await runMigrations(pool);
  const fake = await startFakeGitHost(options.launcher ? { host: "0.0.0.0", publicHost: "host.docker.internal" } : {});
  const instanceId = `t${Math.random().toString(36).slice(2, 10)}`;
  const launcher = options.launcher ? await startLauncher(instanceId) : null;
  const web = mkdtempSync(join(tmpdir(), "web-"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>one-loop</title>");

  const parsed = parseInstallConfig({
    appDomain: "one-loop.test",
    previewDomain: "preview.oneloop.example",
    databaseUrl: db.url,
    masterKeyFile: "/dev/null",
    firstAdmin: { host: "github", username: "first-admin" },
    portPool: { from: 30100, to: 30199 },
    github: { appId: fake.github.config.appId, appSlug: fake.github.config.appSlug, clientId: "x", clientSecretFile: "x", privateKeyFile: "x", apiUrl: fake.github.config.apiUrl, webUrl: fake.github.config.webUrl },
    gitlab: { baseUrl: fake.gitlab.config.baseUrl, clientId: "x", clientSecretFile: "x" },
    testMode: true,
    dataDir: mkdtempSync(join(tmpdir(), "ol-data-")),
    instanceId,
    runBaseImage: RUN_BASE_TEST_IMAGE,
    ...(launcher ? { launcherSocket: launcher.socket } : {}),
    ...(options.listen ? { listen: { host: "0.0.0.0", port: await freePort() } } : {}),
    ...overrides,
  });
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));

  const newDeps = (): AppDeps =>
    createDeps(parsed.config, pool, createCipher(Buffer.alloc(32, 1)), {
      github: createGitHubProvider({ ...fake.github.config }),
      gitlab: createGitLabProvider({ ...fake.gitlab.config }),
      local: createLocalProvider(),
      ...options.providers,
    });
  let deps = newDeps();
  await deps.jobs.start();
  let app = await buildServer({ webRoot: web, checkDatabase: async () => true, api: deps });
  if (options.listen) await app.listen({ host: "0.0.0.0", port: parsed.config.listen.port });

  async function loginRaw(host: "github" | "gitlab", username: string): Promise<LightMyRequestResponse> {
    const id = idFor(host, username);
    if (host === "github") fake.github.addUser({ login: username, id, name: username });
    else fake.gitlab.addUser({ login: username, id, name: username });
    fake[host].setNextLogin(username);
    const start = await app.inject({ method: "GET", url: `/auth/login/${host}` });
    const stateCookie = start.cookies.find((c) => c.name === "ol_oauth_state");
    const toHost = await fetch(start.headers.location as string, { redirect: "manual" });
    const back = new URL(toHost.headers.get("location") ?? "");
    return app.inject({ method: "GET", url: back.pathname + back.search, cookies: stateCookie ? { ol_oauth_state: stateCookie.value } : {} });
  }

  async function login(host: "github" | "gitlab", username: string): Promise<Session> {
    const res = await loginRaw(host, username);
    const session = res.cookies.find((c) => c.name === "ol_session");
    if (!session) throw new Error(`login refused: ${res.headers.location}`);
    const me = await app.inject({ method: "GET", url: "/api/me", cookies: { ol_session: session.value } });
    const body = me.json() as { csrfToken: string; member: { id: string } };
    return { cookie: session.value, csrf: body.csrfToken, memberId: body.member.id };
  }

  async function member(username: string, role: "contributor" | "builder" | "admin", host: "github" | "gitlab" = "github"): Promise<Session> {
    await pool.query("insert into invites (host, username, role) values ($1, $2, $3)", [host, username.toLowerCase(), role]);
    return login(host, username);
  }

  const harness: Harness = {
    app,
    fake,
    deps,
    pool,
    loginRaw,
    login,
    member,
    async restartApp() {
      deps.queue.close();
      await app.close();
      await deps.runEvents.stop();
      await deps.jobs.stop();
      deps = newDeps();
      await deps.jobs.start();
      app = await buildServer({ webRoot: web, checkDatabase: async () => true, api: deps });
      if (options.listen) await app.listen({ host: "0.0.0.0", port: parsed.config.listen.port });
      harness.app = app;
      harness.deps = deps;
      await deps.engine.startWorkers();
      deps.queue.start(300);
    },
    stop: async () => {
      deps.queue.close();
      await app.close();
      await deps.runEvents.stop();
      await deps.jobs.stop();
      await launcher?.stop();
      await pool.end();
      await fake.stop();
      await db.stop();
    },
  };
  return harness;
}

/** Builds inject options for an authenticated, CSRF-protected request. */
export function as(s: Session) {
  return { cookies: { ol_session: s.cookie }, headers: { "x-csrf-token": s.csrf } };
}
