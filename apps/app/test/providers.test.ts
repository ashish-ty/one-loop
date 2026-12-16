import { describe, expect, it } from "vitest";
import { modelProvider } from "../src/harness/providers.js";

describe("modelProvider", () => {
  it("is Anthropic for Claude Code, whatever the model is called", () => {
    expect(modelProvider("claude-code", "claude-sonnet-5-5")).toBe("anthropic");
    expect(modelProvider("claude-code", "deepseek-flash")).toBe("anthropic");
  });

  it("reads opencode's provider prefix, defaulting to Anthropic", () => {
    expect(modelProvider("opencode", "openrouter/deepseek/deepseek-flash")).toBe("openrouter");
    expect(modelProvider("opencode", "claude-sonnet-5-5")).toBe("anthropic");
    expect(modelProvider("opencode", null)).toBe("anthropic");
  });

  it("reads Pi's provider prefix the same way", () => {
    expect(modelProvider("pi", "openrouter/deepseek/deepseek-flash")).toBe("openrouter");
    expect(modelProvider("pi", "claude-sonnet-5-5")).toBe("anthropic");
    expect(modelProvider("pi", null)).toBe("anthropic");
  });

  it("is none for the fake agent", () => {
    expect(modelProvider("fake", "anything")).toBeNull();
  });
});
