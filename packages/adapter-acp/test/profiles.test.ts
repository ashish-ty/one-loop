import { describe, expect, it } from "vitest";
import { claudeCodeProfile, opencodeConfig, opencodeModel, opencodeProfile, profileFor } from "../src/index.js";

const ctx = { proxyUrl: "http://host.docker.internal:8080/proxy", proxyToken: "olp_x", model: "claude-sonnet-5-5", home: "/home/agent", webToolsAllowed: true };

describe("Harness profiles", () => {
  it("registers Claude Code and opencode", () => {
    expect(profileFor("claude-code").name).toBe("claude-code");
    expect(profileFor("opencode").name).toBe("opencode");
  });

  it("points Claude Code at the model proxy with the proxy token as its key", () => {
    const l = claudeCodeProfile.launch(ctx);
    expect(l.env).toMatchObject({ ANTHROPIC_BASE_URL: "http://host.docker.internal:8080/proxy/anthropic", ANTHROPIC_API_KEY: "olp_x", ANTHROPIC_MODEL: "claude-sonnet-5-5" });
    expect(claudeCodeProfile.sessionMeta({ cwd: "/w", model: "m", tools: { allow: [], deny: [] }, webAccess: false, mcpServers: [], maxBudgetUsd: 5 })).toEqual({ claudeCode: { options: { model: "m", maxBudgetUsd: 5 } } });
  });

  it("runs opencode with project config off and providers at the proxy", () => {
    const l = opencodeProfile.launch(ctx);
    expect(l.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("1");
    const cfg = JSON.parse(l.env.OPENCODE_CONFIG_CONTENT!) as { model: string; provider: { anthropic: { options: unknown } }; instructions: string[]; permission: { bash: string } };
    expect(cfg.model).toBe("anthropic/claude-sonnet-5-5");
    expect(cfg.provider.anthropic.options).toEqual({ baseURL: "http://host.docker.internal:8080/proxy/anthropic/v1", apiKey: "olp_x" });
    expect(cfg.instructions).toContain("/workspace/AGENTS.md");
    expect(cfg.permission.bash).toBe("ask");
  });

  it("reads provider-prefixed opencode models", () => {
    expect(opencodeModel("openrouter/deepseek/deepseek-v4-flash")).toEqual({ provider: "openrouter", id: "deepseek/deepseek-v4-flash" });
    expect(opencodeModel(null).provider).toBe("anthropic");
    expect(opencodeConfig({ ...ctx, model: "openai/gpt-x" }).enabled_providers).toEqual(["openai"]);
  });
});
