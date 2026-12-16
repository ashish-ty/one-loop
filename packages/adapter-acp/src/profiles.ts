import { existsSync } from "node:fs";
import type { ToolCallInfo } from "./tools-rule.js";
import type { CapabilityMatrix, SessionOpts } from "./types.js";

/** The tool call an ACP permission request carries, as the Adapter reads it. */
export interface PermissionToolCall {
  toolCallId: string;
  title?: string | null;
  kind?: string | null;
  rawInput?: unknown;
  _meta?: Record<string, unknown> | null;
}

export interface LaunchContext {
  /** The model proxy's base URL and this container's proxy token. The real key never enters the container. */
  proxyUrl: string;
  proxyToken: string;
  model: string | null;
  /** Where the Harness keeps sessions: on the Run's session volume. */
  home: string;
  webToolsAllowed: boolean;
  /** one-loop's own MCP server, for Harnesses that only take MCP servers from their config. */
  mcpServers?: Array<{ name: string; url: string; headers: Record<string, string> }>;
}

export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Files the runner writes before starting the Harness (managed config). */
  files: Array<{ path: string; content: string }>;
}

/** A thin layer over the generic ACP Adapter for one Harness. Adding one means passing the conformance suite. */
export interface Profile {
  name: string;
  capabilities: CapabilityMatrix;
  launch(ctx: LaunchContext): Launch;
  /** ACP `_meta` for session/new and session/load, for each Harness's quirks. */
  sessionMeta(opts: SessionOpts): Record<string, unknown> | undefined;
  /** False when the Harness gets one-loop's MCP server from its own config instead of ACP's session/new. */
  mcpOverAcp?: boolean;
  /**
   * Reads a permission request as the tool call the rule decides on, for Harnesses whose
   * requests don't carry it directly (Pi's come from a dialog). Null refuses the request.
   */
  permissionCall?(toolCall: PermissionToolCall): ToolCallInfo | null;
}

export const FAKE_AGENT_BIN = process.env.ONE_LOOP_FAKE_AGENT_BIN ?? "/opt/one-loop/fake-agent/dist/main.js";

/** Test-only: plays a script. Selectable only where the test image sets the flag and ships the binary. */
export const fakeProfile: Profile = {
  name: "fake",
  capabilities: { resume: true, webTools: true, nativeBudget: false, usage: true },
  launch: (ctx) => ({
    command: process.execPath,
    args: [FAKE_AGENT_BIN],
    env: { HOME: ctx.home, FAKE_MODEL_BASE_URL: ctx.proxyUrl, FAKE_MODEL_KEY: ctx.proxyToken, ...(process.env.FAKE_AGENT_SCRIPT ? { FAKE_AGENT_SCRIPT: process.env.FAKE_AGENT_SCRIPT } : {}) },
    files: [],
  }),
  sessionMeta: () => undefined,
};

const registry = new Map<string, Profile>();

export function registerProfile(p: Profile): void {
  registry.set(p.name, p);
}

/** True only in the test-only image: the flag is set and the fake agent is installed. */
export function fakeAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ONE_LOOP_ALLOW_FAKE === "1" && existsSync(FAKE_AGENT_BIN);
}

export function profileFor(harness: string, env: NodeJS.ProcessEnv = process.env): Profile {
  if (harness === "fake") {
    if (!fakeAllowed(env)) throw new Error("the fake Harness exists only in the test image");
    return fakeProfile;
  }
  const p = registry.get(harness);
  if (!p) throw new Error(`no Harness profile named ${harness}`);
  return p;
}
