import type { Profile } from "../profiles.js";

/**
 * Claude Code through claude-agent-acp, pinned in run-base. It runs under managed
 * settings baked into the image (/etc/claude-code), so a checkout's hooks, permission
 * rules, plugins and MCP servers have no effect (ADR 0021). Its key is the Run's proxy
 * token and its base URL the model proxy (ADR 0019); maxBudgetUsd is a backstop only.
 */
export const claudeCodeProfile: Profile = {
  name: "claude-code",
  capabilities: { resume: true, webTools: true, nativeBudget: true, usage: true },
  launch: (ctx) => ({
    command: "claude-agent-acp",
    args: [],
    env: {
      HOME: ctx.home,
      CLAUDE_CONFIG_DIR: `${ctx.home}/.claude`,
      ANTHROPIC_BASE_URL: `${ctx.proxyUrl}/anthropic`,
      ANTHROPIC_API_KEY: ctx.proxyToken,
      ...(ctx.model ? { ANTHROPIC_MODEL: ctx.model } : {}),
      DISABLE_AUTOUPDATER: "1",
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    files: [],
  }),
  sessionMeta: (opts) => ({
    claudeCode: {
      options: {
        ...(opts.model ? { model: opts.model } : {}),
        ...(opts.maxBudgetUsd ? { maxBudgetUsd: opts.maxBudgetUsd } : {}),
      },
    },
  }),
};
