import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envNames, envOwner } from "../src/environments/service.js";
import { as } from "./harness.js";
import { startRunWorld, type RunWorld } from "./run-setup.js";

const SECRET = "qa-grade-secret-42";
const COMPOSE = `services:\n  web:\n    build: \${ONE_LOOP_SRC_WEB}\n    environment:\n      SECRET: \${APP_SECRET}\n    ports:\n      - "127.0.0.1:\${ONE_LOOP_PORT_1}:8080"\n`;
const DOCKERFILE = `FROM busybox:1.36\nCMD ["sh", "-c", "mkdir -p /www && echo \\"$SECRET\\" > /www/index.html && httpd -f -p 8080 -h /www"]\n`;

let w: RunWorld;
let composeRepo: string;
let webRepo: string;
let envId: string;

async function connect(fullPath: string): Promise<string> {
  w.h.fake.github.addRepo({ fullPath, defaultBranch: "main" });
  const avail = (await w.h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(w.admin) })).json().repositories as Array<{ externalId: string; fullPath: string }>;
  const res = await w.h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(w.admin), payload: { host: "github", externalId: avail.find((r) => r.fullPath === fullPath)!.externalId } });
  return res.json().repository.id;
}

const state = async () => (await w.h.app.inject({ method: "GET", url: `/api/environments/${envId}`, ...as(w.admin) })).json().environment;
const definition = (extra: Record<string, unknown> = {}) => ({ name: "qa", composeRepositoryId: composeRepo, composePath: "deploy/compose.yaml", composeRef: "main", repositories: [{ repositoryId: webRepo, dir: "web", baseline: "main" }], portCount: 1, healthCheck: { cmd: "curl -fsS http://web:8080/ >/dev/null", timeoutSec: 60 }, ...extra });

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  composeRepo = await connect("acme/envs");
  webRepo = await connect("acme/web");
  w.h.fake.github.commitFiles("acme/envs", { "deploy/compose.yaml": COMPOSE });
  // Another branch of the compose repo has a file one-loop must never run.
  w.h.fake.github.commitFiles("acme/envs", { "deploy/compose.yaml": "services:\n  web:\n    image: busybox:1.36\n    privileged: true\n" }, "evil");
  w.h.fake.github.commitFiles("acme/web", { Dockerfile: DOCKERFILE });
}, 900_000);
afterAll(async () => {
  if (envId) await w.h.deps.launcher.composeDown({ owner: envOwner(envId), project: envNames(envId).project, volume: envNames(envId).source }).catch(() => undefined);
  await w?.stop();
});

describe("Environments", () => {
  it("deploy their Baseline on create, from the pinned compose file, with secrets only in the compose verb", async () => {
    const res = await w.h.app.inject({ method: "POST", url: "/api/environments", ...as(w.admin), payload: definition() });
    expect(res.statusCode, res.body).toBe(201);
    envId = res.json().id;
    await w.h.app.inject({ method: "PUT", url: `/api/environments/${envId}/secrets/APP_SECRET`, ...as(w.admin), payload: { value: SECRET } });
    // The create's own deploy ran before the secret existed; redeploy with it.
    await expect.poll(async () => (await state()).state, { timeout: 300_000, intervals: [1000] }).not.toBe("deploying");
    const result = await w.h.deps.environments.deployBaseline(envId);
    const env = await state();
    expect(result, env.lastLog.slice(-2000)).toBe("baseline");
    expect(env).toMatchObject({ state: "baseline", lastError: null });
    const port = env.ports[0].hostPort as number;
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text()).catch(() => "")).trim(), { timeout: 30_000 }).toBe(SECRET);
    expect(env.lastLog).not.toContain(SECRET);
    expect(env.lastLog).toContain("acme/envs@main into one-loop-compose");
    // A Run's env never carries Environment secrets.
    expect(Object.values(await w.h.deps.runSecrets.env({ kind: "run", id: "00000000-0000-4000-8000-000000000000" }))).not.toContain(SECRET);
  }, 600_000);

  it("are visible to every Member, the definition only to Admins", async () => {
    const env = (await w.h.app.inject({ method: "GET", url: `/api/environments/${envId}`, ...as(w.owner) })).json().environment;
    expect(env).toMatchObject({ name: "qa", state: "baseline", definition: null, lastLog: null });
    expect((await w.h.app.inject({ method: "POST", url: "/api/environments", ...as(w.builder), payload: definition({ name: "uat" }) })).statusCode).toBe(403);
  });

  it("allow only Catalog Loops to deploy", async () => {
    const catalog = await w.createLoop("Deploys to qa", { steps: [{ id: "s", prompt: "p", proof: [{ command: "true" }] }] });
    const personal = (await w.h.app.inject({ method: "POST", url: "/api/loops", ...as(w.owner), payload: { home: "personal", definition: { name: "Mine", steps: [{ id: "s", prompt: "p", proof: [{ command: "true" }] }] } } })).json().id;
    const bad = await w.h.app.inject({ method: "PUT", url: `/api/environments/${envId}/loops`, ...as(w.admin), payload: { loopIds: [catalog, personal] } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/Only Catalog Loops/);
    expect((await w.h.app.inject({ method: "PUT", url: `/api/environments/${envId}/loops`, ...as(w.admin), payload: { loopIds: [catalog] } })).statusCode).toBe(200);
    expect((await state()).allowList.map((l: { name: string }) => l.name)).toEqual(["Deploys to qa"]);
  });

  it("apply edits made while it's held at the next reset to Baseline, as a pending change meanwhile", async () => {
    await w.h.pool.query("update environments set state = 'leased' where id = $1", [envId]);
    const res = await w.h.app.inject({ method: "PUT", url: `/api/environments/${envId}`, ...as(w.admin), payload: definition({ maxHoldMinutes: 30 }) });
    expect(res.json()).toEqual({ pending: true });
    expect(await state()).toMatchObject({ pendingChange: true, definition: { maxHoldMinutes: 30 } });
    expect((await w.h.pool.query("select definition->>'maxHoldMinutes' as m from environments where id = $1", [envId])).rows[0].m).toBe("120");
    expect(await w.h.deps.environments.deployBaseline(envId)).toBe("baseline");
    expect(await state()).toMatchObject({ pendingChange: false, state: "baseline" });
    expect((await w.h.pool.query("select definition->>'maxHoldMinutes' as m from environments where id = $1", [envId])).rows[0].m).toBe("30");
  }, 600_000);
});
