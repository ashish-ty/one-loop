import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envNames, envOwner } from "../src/environments/service.js";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunView, type RunWorld } from "./run-setup.js";

const COMPOSE = `services:\n  web:\n    build: \${ONE_LOOP_SRC_WEB}\n    ports:\n      - "127.0.0.1:\${ONE_LOOP_PORT_1}:8080"\n`;
const DOCKERFILE = `FROM busybox:1.36\nCOPY page.txt /www/index.html\nCMD ["httpd", "-f", "-p", "8080", "-h", "/www"]\n`;

let w: RunWorld;
let envId: string;
let port: number;

async function connect(fullPath: string): Promise<string> {
  w.h.fake.github.addRepo({ fullPath, defaultBranch: "main" });
  const avail = (await w.h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(w.admin) })).json().repositories as Array<{ externalId: string; fullPath: string }>;
  return (await w.h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(w.admin), payload: { host: "github", externalId: avail.find((r) => r.fullPath === fullPath)!.externalId } })).json().repository.id;
}

/** A deploy step: commit a page, propose the deploy, then (once live) fetch the page from the Environment. */
const deployLoop = (name: string, page: string, after: unknown[]) =>
  w.createLoop(name, {
    steps: [
      {
        id: "ship",
        prompt: fakeScript([{ run: `printf '${page}' > page.txt && git add page.txt && git commit -qm page` }, { call: { tool: "propose_deploy", args: { note: page } } }, { setNext: after }]),
        proof: [{ command: `grep -q ${page} got.txt` }],
        gated: [{ action: "deploy", environment: "qa", ask: false }],
      },
    ],
  });
const fetchPage = { run: "curl -fsS http://web:8080/ > got.txt" };
const served = () => fetch(`http://127.0.0.1:${port}/`).then((r) => r.text()).catch(() => "");
const lease = async (runId: string) => (await w.h.pool.query("select end_reason, ended_at, hold_from_running_ms from leases where run_id = $1", [runId])).rows[0];

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  const composeRepo = await connect("acme/envs");
  w.h.fake.github.commitFiles("acme/envs", { "compose.yaml": COMPOSE });
  w.h.fake.github.commitFiles("acme/world", { Dockerfile: DOCKERFILE, "page.txt": "baseline" });
  const worldRepo = (await w.h.pool.query("select id from repositories where full_path = 'acme/world'")).rows[0].id;
  const res = await w.h.app.inject({ method: "POST", url: "/api/environments", ...as(w.admin), payload: { name: "qa", composeRepositoryId: composeRepo, composePath: "compose.yaml", composeRef: "main", repositories: [{ repositoryId: worldRepo, dir: "web", baseline: "main" }], portCount: 1, healthCheck: { cmd: "curl -fsS http://web:8080/", timeoutSec: 60 }, maxHoldMinutes: 30, needsYes: false } });
  envId = res.json().id;
  for (let i = 0; i < 300 && (await w.h.pool.query("select state from environments where id = $1", [envId])).rows[0].state !== "baseline"; i++) await new Promise((r) => setTimeout(r, 1000));
  port = (await w.h.pool.query("select port from port_leases where owner_kind = 'env' and owner_id = $1", [envId])).rows[0].port;
  expect((await served()).trim()).toBe("baseline");
}, 900_000);
afterAll(async () => {
  // A release's Baseline redeploy runs on after the last test; let it finish first.
  for (let i = 0; envId && i < 300 && (await w.h.pool.query("select state from environments where id = $1", [envId])).rows[0]?.state === "deploying"; i++) await new Promise((r) => setTimeout(r, 1000));
  if (envId) await w.h.deps.launcher.composeDown({ owner: envOwner(envId), project: envNames(envId).project, volume: envNames(envId).source }).catch(() => undefined);
  await w?.stop();
});

const allow = async (loopId: string) => {
  const current = (await w.h.pool.query("select loop_id from environment_loops where environment_id = $1", [envId])).rows.map((r) => r.loop_id);
  await w.h.app.inject({ method: "PUT", url: `/api/environments/${envId}/loops`, ...as(w.admin), payload: { loopIds: [...current, loopId] } });
};

describe("Deploys and Leases", () => {
  it("deploy the Run's commit from its checkout; the step runs against it; the span's end releases to Baseline", async () => {
    const loopId = await deployLoop("Ship A", "run-a", [fetchPage, { say: "checked" }]);
    await allow(loopId);
    const runId = await w.raise(loopId, "Ship page A");
    const done = await w.waitFor(runId, ["done", "failed"], 400_000);
    expect(done.run.state, done.run.errorMessage ?? JSON.stringify(done.passes)).toBe("done");
    expect(await lease(runId)).toMatchObject({ end_reason: "span_end" });
    const commits = (await w.h.pool.query("select commits from deploy_requests where run_id = $1", [runId])).rows[0].commits;
    expect(commits[0]).toMatchObject({ dir: "web", commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
    await expect.poll(async () => (await served()).trim(), { timeout: 300_000, interval: 1000 }).toBe("baseline");
  }, 900_000);

  it("queue a second Run FIFO while the first holds the Environment, and serve it once released", async () => {
    const holdLoop = await deployLoop("Ship and hold", "run-b", [fetchPage, { hang: true }]);
    const nextLoop = await deployLoop("Ship next", "run-c", [fetchPage, { say: "checked" }]);
    await allow(holdLoop);
    await allow(nextLoop);
    const a = await w.raise(holdLoop, "Hold qa");
    await expect.poll(async () => (await served()).trim(), { timeout: 300_000, interval: 1000 }).toBe("run-b");
    const b = await w.raise(nextLoop, "Wait for qa");
    const waiting = (await w.waitFor(b, ["paused"], 300_000)) as RunView & { waitingFor: { label: string } | null };
    expect(waiting.run.reason).toBe("environment");
    expect(waiting.waitingFor?.label).toBe("Waiting for qa (1st)");
    const waitStarted = Date.now();
    await new Promise((r) => setTimeout(r, 3000));
    expect((await w.h.app.inject({ method: "POST", url: `/api/runs/${a}/cancel`, ...as(w.owner) })).statusCode).toBe(204);
    const done = await w.waitFor(b, ["done", "failed"], 600_000);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    expect(await lease(a)).toMatchObject({ end_reason: "run_ended" });
    // Queue wait never counts as running time.
    expect(Number(done.run.runningMs)).toBeLessThan(Date.now() - waitStarted);
  }, 1_200_000);

  it("fail the step when the hold runs out", async () => {
    const loopId = await deployLoop("Ship and dawdle", "run-d", [fetchPage, { hang: true }]);
    await allow(loopId);
    const runId = await w.raise(loopId, "Dawdle on qa");
    await expect.poll(async () => (await lease(runId))?.hold_from_running_ms ?? null, { timeout: 400_000, interval: 1000 }).not.toBeNull();
    await expect.poll(async () => (await served()).trim(), { timeout: 60_000 }).toBe("run-d");
    expect(await w.h.deps.deploys.checkHolds(new Date(Date.now() + 31 * 60_000))).toBe(1);
    expect(await lease(runId)).toMatchObject({ end_reason: "max_hold" });
    await expect.poll(async () => (await w.h.pool.query("select feedback from passes where run_id = $1 and number = 2", [runId])).rows[0]?.feedback ?? null, { timeout: 120_000 }).toMatch(/hold on qa ran out/);
    await w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(w.owner) });
  }, 900_000);
});
