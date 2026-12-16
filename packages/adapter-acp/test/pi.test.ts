import { describe, expect, it } from "vitest";
import { decide, piConfig, piPermissionCall, piProfile, profileFor } from "../src/index.js";
import gate, { GATE_DENIED } from "../src/profiles/pi-gate.js";

const ctx = {
  proxyUrl: "http://host.docker.internal:8080/proxy",
  proxyToken: "olp_x",
  model: "claude-sonnet-5-5",
  home: "/home/agent",
  webToolsAllowed: true,
  mcpServers: [{ name: "one-loop", url: "http://127.0.0.1:4100/mcp", headers: { authorization: "Bearer mcp_y" } }],
};

describe("Pi profile", () => {
  it("is registered as pi, with no web tools and no native budget", () => {
    expect(profileFor("pi").name).toBe("pi");
    expect(piProfile.capabilities).toEqual({ resume: true, webTools: false, nativeBudget: false, usage: true });
    expect(piProfile.mcpOverAcp).toBe(false);
  });

  it("runs pi-acp, which starts pi through one-loop's wrapper with the gate extension", () => {
    const l = piProfile.launch(ctx);
    expect(l.command).toBe("pi-acp");
    expect(l.files).toEqual([]);
    expect(l.env).toMatchObject({
      HOME: "/home/agent",
      PI_CODING_AGENT_DIR: "/home/agent/.pi/agent",
      PI_ACP_PI_COMMAND: "/opt/one-loop/pi/pi-one-loop",
      PI_OFFLINE: "1",
      PI_SKIP_VERSION_CHECK: "1",
      PI_TELEMETRY: "0",
    });
    expect(l.env.ONE_LOOP_PI_GATE).toMatch(/pi-gate\.js$/);
  });

  it("points every provider at the model proxy with the proxy token, and picks the model", () => {
    const cfg = piConfig(ctx);
    expect(cfg.models.providers.anthropic).toEqual({ baseUrl: "http://host.docker.internal:8080/proxy/anthropic", apiKey: "olp_x" });
    expect(cfg.models.providers.openai.baseUrl).toBe("http://host.docker.internal:8080/proxy/openai");
    expect(cfg.models.providers.openrouter.baseUrl).toBe("http://host.docker.internal:8080/proxy/openrouter");
    expect(cfg.settings).toMatchObject({ defaultProvider: "anthropic", defaultModel: "claude-sonnet-5-5", defaultProjectTrust: "never", enableInstallTelemetry: false });
    expect(piConfig({ ...ctx, model: "openrouter/deepseek/deepseek-v4-flash" }).settings).toMatchObject({ defaultProvider: "openrouter", defaultModel: "deepseek/deepseek-v4-flash" });
  });

  it("declares one-loop's MCP server directly to the model, not behind codemode", () => {
    expect(piConfig(ctx).mcp).toEqual({ mcpServers: { "one-loop": { url: "http://127.0.0.1:4100/mcp", headers: { authorization: "Bearer mcp_y" }, exposure: "direct" } } });
  });

  it("passes the config to the wrapper through env", () => {
    const l = piProfile.launch(ctx);
    const cfg = piConfig(ctx);
    expect(JSON.parse(l.env.ONE_LOOP_PI_MODELS!)).toEqual(cfg.models);
    expect(JSON.parse(l.env.ONE_LOOP_PI_SETTINGS!)).toEqual(cfg.settings);
    expect(JSON.parse(l.env.ONE_LOOP_PI_MCP!)).toEqual(cfg.mcp);
  });
});

/** What pi-acp sends the runner for the gate's ctx.ui.confirm. */
const confirmRequest = (title: string, message: string) => ({ toolCallId: "pi-ui-1", title, kind: "other" as const, rawInput: { method: "confirm", title, message } });

describe("Pi's permission requests", () => {
  it("reads the gate's confirm as the tool call it is asking about", () => {
    const req = confirmRequest("Bash", JSON.stringify({ oneLoopGate: 1, tool: "bash", input: { command: "git push origin main" } }));
    expect(piPermissionCall(req)).toEqual({ title: "Bash", name: "bash", kind: "execute", rawInput: { command: "git push origin main" } });
    expect(piPermissionCall(confirmRequest("Edit", JSON.stringify({ oneLoopGate: 1, tool: "edit", input: { path: "a.ts" } })))).toMatchObject({ name: "edit", kind: "edit" });
  });

  it("lets the tools rule decide a Pi call like any other Harness's", () => {
    const call = (tool: string, input: unknown) => piPermissionCall(confirmRequest(tool, JSON.stringify({ oneLoopGate: 1, tool, input })))!;
    expect(decide({ allow: [], deny: [] }, call("bash", { command: "git push" }), { webAccess: false }).allow).toBe(false);
    expect(decide({ allow: [], deny: [], readOnly: true }, call("write", { path: "x" }), { webAccess: false }).allow).toBe(false);
    expect(decide({ allow: [], deny: [], readOnly: true }, call("bash", { command: "git status" }), { webAccess: false }).allow).toBe(true);
    expect(decide({ allow: [], deny: [], readOnly: true }, call("bash", { command: "rm -rf src" }), { webAccess: false }).allow).toBe(false);
  });

  it("refuses any other dialog, so nothing but the gate can ask", () => {
    expect(piPermissionCall(confirmRequest("Trust project?", "/workspace"))).toBeNull();
    expect(piPermissionCall(confirmRequest("x", JSON.stringify({ tool: "bash" })))).toBeNull();
    expect(piPermissionCall({ toolCallId: "1", title: "x" })).toBeNull();
  });
});

type Handler = (event: { toolName: string; input: unknown }, ctx: unknown) => Promise<unknown>;

function loadGate(): Handler {
  let handler: Handler | null = null;
  gate({ on: (name, h) => void (name === "tool_call" && (handler = h as Handler)) });
  if (!handler) throw new Error("the gate registered no tool_call hook");
  return handler;
}

describe("Pi gate extension", () => {
  it("asks the runner about every tool call and blocks what it refuses", async () => {
    const hook = loadGate();
    const asked: Array<[string, string]> = [];
    const ui = (answer: boolean) => ({ hasUI: true, ui: { confirm: async (t: string, m: string) => (asked.push([t, m]), answer) } });
    expect(await hook({ toolName: "bash", input: { command: "ls" } }, ui(true))).toBeUndefined();
    expect(await hook({ toolName: "write", input: { path: "x" } }, ui(false))).toEqual({ block: true, reason: GATE_DENIED });
    expect(asked[0]).toEqual(["Bash", JSON.stringify({ oneLoopGate: 1, tool: "bash", input: { command: "ls" } })]);
  });

  it("lets one-loop's own tools through without asking", async () => {
    const hook = loadGate();
    const ctx = { hasUI: true, ui: { confirm: async () => { throw new Error("asked"); } } };
    expect(await hook({ toolName: "mcp__one_loop__submit_output", input: {} }, ctx)).toBeUndefined();
  });

  it("blocks everything when there is no one to ask", async () => {
    const hook = loadGate();
    expect(await hook({ toolName: "read", input: {} }, { hasUI: false })).toMatchObject({ block: true });
    expect(await hook({ toolName: "read", input: {} }, { hasUI: true, ui: { confirm: async () => { throw new Error("gone"); } } })).toMatchObject({ block: true });
  });
});
