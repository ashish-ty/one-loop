import { fileURLToPath } from "node:url";
import type { LaunchContext, PermissionToolCall, Profile } from "../profiles.js";
import type { ToolCallInfo } from "../tools-rule.js";
import { opencodeModel } from "./opencode.js";
import { GATE_MARKER } from "./pi-gate.js";

/** Root-owned in run-base: writes Pi's config from env, then starts `pi` locked down. */
export const PI_WRAPPER = process.env.ONE_LOOP_PI_WRAPPER ?? "/opt/one-loop/pi/pi-one-loop";
/** The compiled gate extension, next to this file. */
export const PI_GATE = fileURLToPath(new URL("./pi-gate.js", import.meta.url));

/** Providers the model proxy serves that Pi knows, by the path Pi's own base URL ends in. */
const PROXIED_PROVIDERS = ["anthropic", "openai", "openrouter"] as const;

export interface PiConfig {
  models: { providers: Record<(typeof PROXIED_PROVIDERS)[number], { baseUrl: string; apiKey: string }> };
  settings: Record<string, unknown>;
  mcp: { mcpServers: Record<string, { url: string; headers: Record<string, string>; exposure: "direct" }> };
}

/**
 * Pi's models.json, settings.json and mcp.json. Models come from Pi's own catalog, so its
 * cost estimate keeps real prices; a model it doesn't list fails at session start.
 */
export function piConfig(ctx: LaunchContext): PiConfig {
  const { provider, id } = opencodeModel(ctx.model);
  const providers = Object.fromEntries(PROXIED_PROVIDERS.map((p) => [p, { baseUrl: `${ctx.proxyUrl}/${p}`, apiKey: ctx.proxyToken }])) as PiConfig["models"]["providers"];
  return {
    models: { providers },
    settings: {
      defaultProvider: provider,
      defaultModel: id,
      // RPC mode can't ask, and "never" keeps a checkout's .pi settings, MCP servers and extensions out (ADR 0021).
      defaultProjectTrust: "never",
      quietStartup: true,
      enableInstallTelemetry: false,
    },
    // "direct": declared to the model like a built-in tool. The default, codemode, hides it from the model.
    mcp: { mcpServers: Object.fromEntries((ctx.mcpServers ?? []).map((m) => [m.name, { url: m.url, headers: m.headers, exposure: "direct" as const }])) },
  };
}

const KIND: Record<string, ToolCallInfo["kind"]> = { bash: "execute", edit: "edit", write: "edit", read: "read", grep: "search", find: "search", ls: "search" };

/** The tool call behind the gate's confirm, or null for any other dialog, which is refused. */
export function piPermissionCall(toolCall: PermissionToolCall): ToolCallInfo | null {
  const raw = (toolCall.rawInput ?? {}) as { method?: unknown; message?: unknown };
  if (raw.method !== "confirm" || typeof raw.message !== "string") return null;
  let asked: { [GATE_MARKER]?: unknown; tool?: unknown; input?: unknown };
  try {
    asked = JSON.parse(raw.message) as typeof asked;
  } catch {
    return null;
  }
  if (asked[GATE_MARKER] !== 1 || typeof asked.tool !== "string") return null;
  return { title: toolCall.title ?? asked.tool, name: asked.tool, kind: KIND[asked.tool] ?? "other", rawInput: asked.input };
}

/**
 * Pi through pi-acp, both pinned in run-base. pi-acp starts one `pi --mode rpc` per session
 * through one-loop's wrapper, which rewrites Pi's config each time and runs it with project
 * trust off, only the built-in MCP extension and the gate, and no codemode (ADR 0035).
 * It has no budget cap, so cost Stop rules rest on summed usage plus the proxy refusing the token.
 */
export const piProfile: Profile = {
  name: "pi",
  capabilities: { resume: true, webTools: false, nativeBudget: false, usage: true },
  launch: (ctx) => {
    const cfg = piConfig(ctx);
    return {
      command: "pi-acp",
      args: [],
      env: {
        HOME: ctx.home,
        PI_CODING_AGENT_DIR: `${ctx.home}/.pi/agent`,
        PI_ACP_PI_COMMAND: PI_WRAPPER,
        ONE_LOOP_PI_GATE: PI_GATE,
        ONE_LOOP_PI_MODELS: JSON.stringify(cfg.models),
        ONE_LOOP_PI_SETTINGS: JSON.stringify(cfg.settings),
        ONE_LOOP_PI_MCP: JSON.stringify(cfg.mcp),
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
        PI_TELEMETRY: "0",
      },
      files: [],
    };
  },
  sessionMeta: () => undefined,
  mcpOverAcp: false,
  permissionCall: piPermissionCall,
};
