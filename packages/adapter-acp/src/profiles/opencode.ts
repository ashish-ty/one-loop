import type { LaunchContext, Profile } from "../profiles.js";

export const MCP_BRIDGE = process.env.ONE_LOOP_MCP_BRIDGE ?? "/opt/one-loop/runner/dist/mcp-bridge.js";

/** opencode names models provider/model; a bare name is Anthropic's. */
export function opencodeModel(model: string | null): { provider: string; id: string } {
  const m = model ?? "claude-sonnet-5-5";
  const i = m.indexOf("/");
  return i > 0 ? { provider: m.slice(0, i), id: m.slice(i + 1) } : { provider: "anthropic", id: m };
}

/** The config opencode runs with: providers at the model proxy, every permission asked of the runner. */
export function opencodeConfig(ctx: LaunchContext & { instructions?: string[] }): Record<string, unknown> {
  const { provider, id } = opencodeModel(ctx.model);
  const providerConfig = (name: string, path: string) => ({
    options: { baseURL: `${ctx.proxyUrl}/${name}${path}`, apiKey: ctx.proxyToken },
    models: name === provider ? { [id]: { name: id, cost: { input: 3, output: 15 }, limit: { context: 200_000, output: 32_000 } } } : {},
  });
  return {
    $schema: "https://opencode.ai/config.json",
    model: `${provider}/${id}`,
    small_model: `${provider}/${id}`,
    autoupdate: false,
    share: "disabled",
    enabled_providers: [provider],
    provider: {
      anthropic: providerConfig("anthropic", "/v1"),
      openai: providerConfig("openai", ""),
      openrouter: providerConfig("openrouter", ""),
    },
    // The runner answers every request from the step's tools rule (spec: Agents).
    permission: { edit: "ask", bash: "ask", webfetch: "ask", websearch: "ask", external_directory: "ask", doom_loop: "ask" },
    instructions: ctx.instructions ?? ["/workspace/AGENTS.md", "/workspace/*/AGENTS.md"],
    // In ACP mode opencode starts only local (stdio) MCP servers from its config; the runner's
    // bridge relays them to its HTTP MCP server.
    mcp: Object.fromEntries((ctx.mcpServers ?? []).map((m) => [m.name, { type: "local", command: [process.execPath, MCP_BRIDGE, m.url], enabled: true }])),
    plugin: [],
  };
}

/**
 * opencode through `opencode acp`, pinned in run-base. Project config is off
 * (OPENCODE_DISABLE_PROJECT_CONFIG), so a checkout's opencode.json, plugins and MCP
 * servers never load; AGENTS.md comes back through `instructions` by absolute path
 * (ADR 0021). It has no budget cap, so cost Stop rules rest on summed usage plus the
 * proxy refusing the token.
 */
export const opencodeProfile: Profile = {
  name: "opencode",
  capabilities: { resume: true, webTools: true, nativeBudget: false, usage: true },
  launch: (ctx) => ({
    command: "opencode",
    args: ["acp"],
    env: {
      HOME: ctx.home,
      XDG_CONFIG_HOME: `${ctx.home}/.config`,
      XDG_DATA_HOME: `${ctx.home}/.local/share`,
      XDG_CACHE_HOME: `${ctx.home}/.cache`,
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_MODELS_FETCH: "1",
      OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
      OPENCODE_DISABLE_LSP_DOWNLOAD: "1",
      OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeConfig(ctx)),
      ...(process.env.ONE_LOOP_HARNESS_DEBUG ? { OPENCODE_PRINT_LOGS: "1", OPENCODE_LOG_LEVEL: "DEBUG" } : {}),
    },
    files: [],
  }),
  sessionMeta: () => undefined,
  mcpOverAcp: false,
};
