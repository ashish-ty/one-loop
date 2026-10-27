#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import type { Owner } from "@one-loop/protocol";
import { agentEnv, spawnAgent } from "./agent-process.js";
import { GatewayClient } from "./gateway-client.js";

export const RUNNER_VERSION = process.env.ONE_LOOP_RUNNER_VERSION ?? "dev";

function readBootstrap(): { url: string; token: string; owner: Owner } {
  const url = process.env.ONE_LOOP_GATEWAY_URL;
  const token = process.env.ONE_LOOP_GATEWAY_TOKEN;
  const [kind, id] = (process.env.ONE_LOOP_OWNER ?? "").split(":");
  // The token lives only in this process's memory from here on.
  delete process.env.ONE_LOOP_GATEWAY_TOKEN;
  if (!url || !token || !kind || !id) throw new Error("runner needs ONE_LOOP_GATEWAY_URL, ONE_LOOP_GATEWAY_TOKEN and ONE_LOOP_OWNER");
  return { url, token, owner: { kind: kind as Owner["kind"], id } };
}

/** Proves the uid split: the agent can't read the runner's environment or regain its uid. */
async function selftest(): Promise<void> {
  const token = process.env.ONE_LOOP_GATEWAY_TOKEN ?? "";
  const probe = spawnAgent("sh", ["-c", `id -u; cat /proc/${process.pid}/environ 2>/dev/null | tr '\\0' '\\n' | grep -c ONE_LOOP_GATEWAY_TOKEN || true; env | grep -c ONE_LOOP_GATEWAY_TOKEN || true; setpriv --reuid=1001 true 2>/dev/null && echo regained || echo stuck`], { env: agentEnv(process.env), stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  probe.stdout?.on("data", (c: Buffer) => (out += c.toString()));
  await new Promise((r) => probe.on("close", r));
  const [agentUid, procEnvHits, ownEnvHits, regain] = out.trim().split("\n");
  console.log(
    JSON.stringify({
      runnerUid: process.getuid?.(),
      agentUid: Number(agentUid),
      agentReadsRunnerEnv: Number(procEnvHits) > 0,
      agentInheritsToken: Number(ownEnvHits) > 0,
      agentRegainsRunnerUid: regain === "regained",
      tokenWasSet: token.length > 0,
      setprivAvailable: spawnSync("setpriv", ["--version"]).status === 0,
    }),
  );
}

async function main(): Promise<void> {
  if (process.argv[2] === "selftest") return selftest();
  const boot = readBootstrap();
  const client = new GatewayClient({ ...boot, runnerVersion: RUNNER_VERSION, stateFile: process.env.ONE_LOOP_RUNNER_STATE });
  client.onFatal((reason) => {
    console.error(`gateway refused this runner: ${reason}`);
    process.exit(2);
  });
  client.onControl(async (p) => {
    if (p.op === "ping") return { pong: true };
    if (p.op === "shutdown") {
      await client.flush().catch(() => undefined);
      setImmediate(() => process.exit(0));
      return { ok: true };
    }
    throw new Error(`${p.op} isn't available yet`);
  });
  client.start();
  client.emit("runner_started", { runnerVersion: RUNNER_VERSION });
  const stop = () => {
    void client.flush(5000).finally(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
