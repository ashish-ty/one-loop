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
      expect(await h.deps.gateway.control(owner, { op: "ping" })).toEqual({ pong: true, busy: false });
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

describe("a prompt turn in a Run container", () => {
  it("plays through the runner, the fake Harness and the MCP tools, ending in turn_ended", async () => {
    const owner: Owner = { kind: "run", id: randomUUID() };
    const token = await h.deps.tokens.issue(owner, "gateway");
    const { id } = await h.deps.launcher.start(runnerSpec(owner, { ONE_LOOP_GATEWAY_TOKEN: token, ONE_LOOP_GATEWAY_URL: `ws://host.docker.internal:${port}/gateway`, ONE_LOOP_OWNER: `run:${owner.id}` }));
    try {
      await h.deps.gateway.waitForRunner(owner, 30_000);
      const script = [{ say: "working" }, { tool: { title: "Run", command: "id -u" } }, { tool: { title: "Run", command: "git push origin main" } }, { call: { tool: "propose_push", args: { message: "Done" } } }, { submit: { summary: "all done" } }];
      const accepted = await h.deps.gateway.control(owner, {
        op: "prompt",
        turn: { turnId: "t1", sessionKey: "step:do-it", harness: "fake", cwd: "/workspace", text: "Do it\n```fake-agent\n" + JSON.stringify(script) + "\n```", outputFields: { summary: "string" }, gated: [{ action: "push", ask: true }] },
      });
      expect(accepted).toEqual({ accepted: true });
      let ended: { payload: Record<string, unknown> } | undefined;
      const deadline = Date.now() + 30_000;
      while (!ended && Date.now() < deadline) {
        ended = (await h.pool.query("select payload from run_events where run_id = $1 and kind = 'turn_ended'", [owner.id])).rows[0];
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(ended?.payload).toMatchObject({ stopReason: "end_turn", output: { summary: "all done" }, proposals: [{ action: "push", args: { message: "Done" } }], error: null });
      const perms = (await h.pool.query("select payload from run_events where run_id = $1 and kind = 'permission_answered' order by seq", [owner.id])).rows.map((r) => r.payload.decision);
      expect(perms).toEqual(["allow", "deny"]);
      const out = (await h.pool.query("select payload from run_events where run_id = $1 and kind = 'tool_call_update' order by seq", [owner.id])).rows.map((r) => JSON.stringify(r.payload));
      expect(out.some((o) => o.includes('"output":"1000\\n"'))).toBe(true);
    } finally {
      await h.deps.launcher.remove(id);
    }
  });
});
