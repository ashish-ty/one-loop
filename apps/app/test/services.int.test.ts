import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

const reachDb = "bash -c 'echo > /dev/tcp/db/5432'";
let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({
    cpus: 2,
    checkCommand: reachDb,
    services: [{ name: "db", image: "postgres:16-alpine", env: { POSTGRES_DB: "app" }, setupSecrets: ["POSTGRES_PASSWORD"], healthCheck: { cmd: "pg_isready -U postgres", intervalSec: 1, retries: 90 } }],
    setupSecrets: { POSTGRES_PASSWORD: "pg-setup-secret-123" },
  });
}, 900_000);
afterAll(async () => {
  await w.stop();
});

describe("Workspace Services", () => {
  let runId: string;

  it("start on the Run's own network, reachable by name, counted in the Workspace's limits", async () => {
    const loopId = await w.createLoop("Use the db", {
      steps: [{ id: "use", prompt: fakeScript([{ run: reachDb }, { call: { tool: "ask_member", args: { question: "Pause?" } } }, { setNext: [{ run: reachDb }, { say: "back" }] }]), proof: [{ command: reachDb }] }],
    });
    runId = await w.raise(loopId, "Use the database");
    const paused = await w.waitFor(runId, ["paused", "failed"]);
    expect(paused.run.state, paused.run.errorMessage ?? "").toBe("paused");
    const events = (await w.h.pool.query("select kind, payload from run_events where run_id = $1 and kind = 'services'", [runId])).rows;
    expect(events[0].payload.logs).toContain("[service db] healthy");
  });

  it("stop on pause and keep their data on the Run's volumes", async () => {
    await expect.poll(() => w.h.deps.launcher.list({ kind: "run", id: runId }), { timeout: 20_000 }).toEqual([]);
    const vols = execFileSync("docker", ["volume", "ls", "-q", "--filter", `name=ol-run-${runId}-svc-db`], { encoding: "utf8" }).trim();
    expect(vols).toBe(`ol-run-${runId}-svc-db`);
    const item = (await w.waitFor(runId, ["paused"])).openItem!;
    await w.h.app.inject({ method: "POST", url: `/api/inbox/${item.id}/answer`, ...as(w.owner), payload: { text: "yes" } });
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    // The second start found the database the first one made.
    const dir = join(w.h.deps.config.dataDir, "runs", runId);
    const serviceLogs = () => readdirSync(dir).filter((f) => f.startsWith("service-db")).map((f) => readFileSync(join(dir, f), "utf8"));
    await expect.poll(() => serviceLogs().length, { timeout: 30_000 }).toBe(2);
    const logs = serviceLogs();
    expect(logs.some((l) => l.includes("Skipping initialization"))).toBe(true);
  });

  it("get their Setup secrets at create, and no other Run's network reaches them", async () => {
    const loopId = await w.createLoop("Hold", { steps: [{ id: "hold", prompt: fakeScript([{ hang: true }]), proof: [{ command: "true" }] }] });
    const a = await w.raise(loopId, "Hold A");
    await w.waitFor(a, ["running"]);
    await expect.poll(async () => (await w.h.deps.launcher.list({ kind: "run", id: a })).length, { timeout: 30_000 }).toBe(2);
    const containers = await w.h.deps.launcher.list({ kind: "run", id: a });
    const svc = containers.find((c) => c.role === "service-db");
    {
      const env = execFileSync("docker", ["inspect", "-f", "{{json .Config.Env}}", svc!.id], { encoding: "utf8" });
      expect(env).toContain("POSTGRES_PASSWORD=pg-setup-secret-123");
      const nets = execFileSync("docker", ["inspect", "-f", "{{json .NetworkSettings.Networks}}", svc!.id], { encoding: "utf8" });
      expect(Object.keys(JSON.parse(nets))).toEqual([`ol-run-${a}`]);
      const run = containers.find((c) => c.role === "run")!;
      expect(execFileSync("docker", ["inspect", "-f", "{{.HostConfig.NanoCpus}}", run.id], { encoding: "utf8" }).trim()).toBe(String(1e9));
    }
  });
});
