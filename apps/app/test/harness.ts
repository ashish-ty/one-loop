import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { createDb, runMigrations } from "@one-loop/db";
import { startFakeGitHost, type FakeGitHost } from "@one-loop/fake-git-host";
import { createGitHubProvider, createGitLabProvider } from "@one-loop/git-providers";
import { startPostgres, type TestPostgres } from "@one-loop/test-support";
import { parseInstallConfig, type InstallConfig } from "../src/config.js";
import type { AppDeps } from "../src/context.js";
import { createCipher } from "../src/crypto.js";
import { DomainEvents } from "../src/events.js";
import { SecretsStore } from "../src/secrets/store.js";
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
  stop(): Promise<void>;
}

let userSeq = 5000;
const userIds = new Map<string, number>();
const idFor = (host: string, username: string) => {
  const key = `${host}:${username.toLowerCase()}`;
  if (!userIds.has(key)) userIds.set(key, userSeq++);
  return userIds.get(key)!;
};

export async function startHarness(overrides: Partial<InstallConfig> = {}): Promise<Harness> {
  const db: TestPostgres = await startPostgres();
  const pool = new pg.Pool({ connectionString: db.url });
  await runMigrations(pool);
  const fake = await startFakeGitHost();
  const web = mkdtempSync(join(tmpdir(), "web-"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>one-loop</title>");

  const parsed = parseInstallConfig({
    appDomain: "one-loop.test",
    previewDomain: "preview.oneloop.example",
    databaseUrl: db.url,
    masterKeyFile: "/dev/null",
    firstAdmin: { host: "github", username: "first-admin" },
    portPool: { from: 30000, to: 30099 },
    github: { appId: fake.github.config.appId, appSlug: fake.github.config.appSlug, clientId: "x", clientSecretFile: "x", privateKeyFile: "x", apiUrl: fake.github.config.apiUrl, webUrl: fake.github.config.webUrl },
    gitlab: { baseUrl: fake.gitlab.config.baseUrl, clientId: "x", clientSecretFile: "x" },
    testMode: true,
    ...overrides,
  });
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));

  const database = createDb(pool);
  const cipher = createCipher(Buffer.alloc(32, 1));
  const deps: AppDeps = {
    config: parsed.config,
    pool,
    db: database,
    cipher,
    secrets: new SecretsStore(database, cipher),
    events: new DomainEvents(),
    providers: {
      github: createGitHubProvider({ ...fake.github.config }),
      gitlab: createGitLabProvider({ ...fake.gitlab.config }),
    },
  };
  const app = await buildServer({ webRoot: web, checkDatabase: async () => true, api: deps });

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

  return {
    app,
    fake,
    deps,
    pool,
    loginRaw,
    login,
    member,
    stop: async () => {
      await app.close();
      await pool.end();
      await fake.stop();
      await db.stop();
    },
  };
}

/** Builds inject options for an authenticated, CSRF-protected request. */
export function as(s: Session) {
  return { cookies: { ol_session: s.cookie }, headers: { "x-csrf-token": s.csrf } };
}
