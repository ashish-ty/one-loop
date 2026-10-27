import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";

export const RUNNER_UID = 1001;
export const AGENT_UID = 1000;

/** Env names that never reach a Harness process. */
const NEVER_PASS = /^(ONE_LOOP_GATEWAY_TOKEN|ONE_LOOP_GATEWAY_URL|ONE_LOOP_RUNNER_STATE)$/;

export function agentEnv(base: NodeJS.ProcessEnv, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !NEVER_PASS.test(k)) env[k] = v;
  return { ...env, HOME: extra.HOME ?? "/home/agent", ...extra };
}

/**
 * Starts a Harness process as the agent's uid with no capabilities (ADR 0030).
 * Outside a Run container (tests on a dev machine) it runs as the current user.
 */
export function spawnAgent(command: string, args: string[], opts: SpawnOptions & { env: Record<string, string> }): ChildProcess {
  const dropping = process.getuid?.() === RUNNER_UID && existsSync("/usr/bin/setpriv");
  if (!dropping) return spawn(command, args, opts);
  return spawn(
    "/usr/bin/setpriv",
    [`--reuid=${AGENT_UID}`, `--regid=${AGENT_UID}`, "--clear-groups", "--inh-caps=-all", "--ambient-caps=-all", "--bounding-set=-all", "--", command, ...args],
    opts,
  );
}
