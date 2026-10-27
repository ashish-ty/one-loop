#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { connectDocker } from "./docker.js";
import { Launcher } from "./launcher.js";
import { runPreflight } from "./preflight.js";
import { createLauncherServer } from "./server.js";

const socketPath = process.env.LAUNCHER_SOCKET ?? "/var/run/one-loop/launcher.sock";
const instanceId = process.env.ONE_LOOP_INSTANCE_ID ?? "one-loop";
const gvisorEnabled = process.env.ONE_LOOP_GVISOR === "1";
const PRUNE_EVERY_MS = 10 * 60_000;

async function main(): Promise<void> {
  const docker = connectDocker();
  const preflight = () => runPreflight(docker, { gvisorEnabled });
  const result = await preflight();

  if (process.argv[2] === "preflight") {
    for (const h of result.hard) console.log(`FAIL  ${h}`);
    for (const s of result.soft) console.log(`WARN  ${s}`);
    if (result.ok) console.log(`OK    Docker ${result.facts.dockerVersion}, cgroup v${result.facts.cgroupVersion}`);
    process.exit(result.ok ? 0 : 1);
  }
  if (!result.ok) {
    for (const h of result.hard) console.error(`preflight failed: ${h}`);
    process.exit(1);
  }
  for (const s of result.soft) console.warn(`preflight warning: ${s}`);

  const runBaseImage = process.env.ONE_LOOP_RUN_BASE_IMAGE ?? "ghcr.io/ashish-ty/one-loop/run-base:dev";
  const launcher = new Launcher(docker, { instanceId, diskQuota: result.facts.diskQuota, runBaseImage });
  mkdirSync(dirname(socketPath), { recursive: true });
  if (existsSync(socketPath)) rmSync(socketPath);
  const server = createLauncherServer(launcher, preflight);
  server.listen(socketPath, () => {
    // Only the app shares this volume; the socket is the launcher's whole surface.
    chmodSync(socketPath, 0o666);
    console.log(`launcher listening on ${socketPath}`);
  });

  const prune = () => void launcher.prune().catch((e: unknown) => console.error("prune failed", e));
  prune();
  const timer = setInterval(prune, PRUNE_EVERY_MS);
  const stop = () => {
    clearInterval(timer);
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
