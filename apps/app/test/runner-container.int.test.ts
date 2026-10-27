import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Owner } from "@one-loop/protocol";
import { startHarness, type Harness } from "./harness.js";

let h: Harness;
let port: number;

beforeAll(async () => {
  h = await startHarness({}, { launcher: true });
  await h.app.listen({ host: "0.0.0.0", port: 0 });
  port = (h.app.server.address() as AddressInfo).port;
}, 300_000);
afterAll(async () => {
  await h.stop();
});

const runnerSpec = (owner: Owner, env: Record<string, string>, cmd: string[] = []) => ({
  owner,
  role: "run",
  image: h.deps.config.runBaseImage,
  entrypoint: ["/opt/one-loop/runner-entry.sh"],
  cmd,
  env,
  limits: { cpus: 0.5, memoryMb: 256 },
  network: `ol-${owner.id}`,
  uidSplit: true,
  hostGateway: true,
});

describe("the runner in a Run container", () => {
  it("runs as uid A and starts the Harness as uid B, which can't read the gateway token", async () => {
    const owner: Owner = { kind: "run", id: randomUUID() };
    const res = await h.deps.launcher.runOnce({ ...runnerSpec(owner, { ONE_LOOP_GATEWAY_TOKEN: "olg_secret-token-value" }, ["selftest"]), timeoutSec: 60 });
    const report = JSON.parse(res.logs.trim().split("\n").pop() ?? "{}");
    expect(report).toEqual({
      runnerUid: 1001,
      agentUid: 1000,
      agentReadsRunnerEnv: false,
      agentInheritsToken: false,
      agentRegainsRunnerUid: false,
      tokenWasSet: true,
      setprivAvailable: true,
    });
  });

  it("dials the gateway at host-gateway with its per-Run token and streams events", async () => {
    const owner: Owner = { kind: "run", id: randomUUID() };
    const token = await h.deps.tokens.issue(owner, "gateway");
    const { id } = await h.deps.launcher.start(runnerSpec(owner, { ONE_LOOP_GATEWAY_TOKEN: token, ONE_LOOP_GATEWAY_URL: `ws://host.docker.internal:${port}/gateway`, ONE_LOOP_OWNER: `run:${owner.id}` }));
    try {
      await h.deps.gateway.waitForRunner(owner, 30_000);
      expect(await h.deps.gateway.control(owner, { op: "ping" })).toEqual({ pong: true });
      const deadline = Date.now() + 10_000;
      let kinds: string[] = [];
      while (Date.now() < deadline && !kinds.includes("runner_started")) {
        kinds = (await h.pool.query("select kind from run_events where run_id = $1", [owner.id])).rows.map((r) => r.kind as string);
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(kinds).toContain("runner_started");
    } finally {
      await h.deps.launcher.remove(id);
    }
  });
});
