#!/usr/bin/env node
/**
 * TEST-ONLY scripted ACP agent. It stands in for a real Harness above the Adapter:
 * it plays a script of messages, tool calls, usage, one-loop MCP tool calls,
 * failures and hangs. Never shipped in a production image.
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { pickTurn, sampleFor, scriptFromPrompt, type Action, type Turn } from "./script.js";

interface SessionState {
  id: string;
  cwd: string;
  mcp: Array<{ name: string; url: string; headers: Record<string, string> }>;
  prompts: string[];
  usedTurns: number[];
  costUsd: number;
  next?: Action[];
}

const stateDir = join(process.env.HOME ?? homedir(), ".fake-agent");
const statePath = (id: string) => join(stateDir, `${id}.json`);
const saveState = (s: SessionState) => {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(statePath(s.id), JSON.stringify(s));
};
const loadState = (id: string): SessionState | null => (existsSync(statePath(id)) ? (JSON.parse(readFileSync(statePath(id), "utf8")) as SessionState) : null);
const scriptTurns: Turn[] = process.env.FAKE_AGENT_SCRIPT ? (JSON.parse(readFileSync(process.env.FAKE_AGENT_SCRIPT, "utf8")) as Turn[]) : [];

class Cancelled extends Error {}

class FakeAgent implements acp.Agent {
  private readonly sessions = new Map<string, SessionState>();
  private readonly aborts = new Map<string, AbortController>();
  private seq = 0;

  constructor(private readonly conn: acp.AgentSideConnection) {}

  async initialize(): Promise<acp.InitializeResponse> {
    return { protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: { loadSession: true } };
  }

  async authenticate(): Promise<acp.AuthenticateResponse> {
    return {};
  }

  private mcpFrom(servers: acp.McpServer[] | undefined): SessionState["mcp"] {
    const out: SessionState["mcp"] = [];
    for (const s of servers ?? []) {
      if (!("type" in s) || s.type !== "http") continue;
      const http = s as acp.McpServerHttp;
      out.push({ name: http.name, url: http.url, headers: Object.fromEntries((http.headers ?? []).map((h: acp.HttpHeader) => [h.name, h.value])) });
    }
    return out;
  }

  async newSession(params: acp.NewSessionRequest): Promise<acp.NewSessionResponse> {
    const id = `fake-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const s: SessionState = { id, cwd: params.cwd, mcp: this.mcpFrom(params.mcpServers), prompts: [], usedTurns: [], costUsd: 0 };
    this.sessions.set(id, s);
    saveState(s);
    return { sessionId: id };
  }

  async loadSession(params: acp.LoadSessionRequest): Promise<acp.LoadSessionResponse> {
    const s = loadState(params.sessionId);
    if (!s) throw acp.RequestError.resourceNotFound(params.sessionId);
    s.cwd = params.cwd;
    s.mcp = this.mcpFrom(params.mcpServers);
    this.sessions.set(s.id, s);
    return {};
  }

  async setSessionMode(): Promise<acp.SetSessionModeResponse> {
    return {};
  }

  async cancel(params: acp.CancelNotification): Promise<void> {
    this.aborts.get(params.sessionId)?.abort();
  }

  async prompt(params: acp.PromptRequest): Promise<acp.PromptResponse> {
    const s = this.sessions.get(params.sessionId);
    if (!s) throw acp.RequestError.resourceNotFound(params.sessionId);
    const text = params.prompt.map((b) => (b.type === "text" ? b.text : "")).join("\n");
    s.prompts.push(text);
    const abort = new AbortController();
    this.aborts.set(s.id, abort);
    let actions = scriptFromPrompt(text);
    if (!actions && s.next) {
      actions = s.next;
      delete s.next;
    }
    if (!actions) {
      const picked = pickTurn(scriptTurns, new Set(s.usedTurns), text);
      if (picked) {
        s.usedTurns.push(picked.index);
        actions = picked.turn.actions;
      }
    }
    saveState(s);
    try {
      for (const a of actions ?? (await this.defaultActions(s))) {
        if (abort.signal.aborted) throw new Cancelled();
        await this.play(s, a, abort.signal);
      }
      return { stopReason: "end_turn" };
    } catch (error) {
      if (error instanceof Cancelled || abort.signal.aborted) return { stopReason: "cancelled" };
      throw error;
    } finally {
      saveState(s);
      this.aborts.delete(s.id);
    }
  }

  private async defaultActions(s: SessionState): Promise<Action[]> {
    const tools = await this.listTools(s);
    return [{ say: "Done." }, ...(tools.some((t) => t.name === "submit_output") ? [{ submit: "sample" as const }] : [])];
  }

  private update(s: SessionState, update: acp.SessionUpdate): Promise<void> {
    return this.conn.sessionUpdate({ sessionId: s.id, update });
  }

  private async mcp<T>(s: SessionState, fn: (c: Client) => Promise<T>): Promise<T> {
    const server = s.mcp[0];
    if (!server) throw new Error("no MCP server was given to this session");
    const client = new Client({ name: "fake-agent", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } }));
    try {
      return await fn(client);
    } finally {
      await client.close();
    }
  }

  private async listTools(s: SessionState): Promise<Array<{ name: string; inputSchema: Record<string, unknown> }>> {
    if (!s.mcp.length) return [];
    return this.mcp(s, async (c) => (await c.listTools()).tools as Array<{ name: string; inputSchema: Record<string, unknown> }>);
  }

  private async callTool(s: SessionState, name: string, args: unknown): Promise<string> {
    const id = `call_${++this.seq}`;
    await this.update(s, { sessionUpdate: "tool_call", toolCallId: id, title: `mcp: ${name}`, kind: "other", status: "in_progress", rawInput: args as Record<string, unknown> });
    const result = await this.mcp(s, (c) => c.callTool({ name, arguments: args as Record<string, unknown> }));
    const text = ((result.content as Array<{ type: string; text?: string }>) ?? []).map((x) => x.text ?? "").join("\n");
    await this.update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: result.isError ? "failed" : "completed", rawOutput: { text } });
    return text;
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolveSleep, reject) => {
      const t = setTimeout(resolveSleep, ms);
      signal.addEventListener("abort", () => {
        clearTimeout(t);
        reject(new Cancelled());
      });
    });
  }

  private async play(s: SessionState, a: Action, signal: AbortSignal): Promise<void> {
    if ("say" in a) return this.update(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: a.say } });
    if ("think" in a) return this.update(s, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: a.think } });
    if ("usage" in a) {
      s.costUsd = a.usage.costUsd;
      return this.update(s, { sessionUpdate: "usage_update", used: a.usage.used ?? 1000, size: 200_000, cost: { amount: a.usage.costUsd, currency: "USD" } });
    }
    if ("tool" in a) {
      const id = `call_${++this.seq}`;
      const rawInput = a.tool.command ? { command: a.tool.command } : ((a.tool.input ?? {}) as Record<string, unknown>);
      const toolCall = { toolCallId: id, title: a.tool.title, kind: (a.tool.kind ?? (a.tool.command ? "execute" : "other")) as acp.ToolKind, status: "pending" as const, rawInput };
      await this.update(s, { sessionUpdate: "tool_call", ...toolCall });
      const res = await this.conn.requestPermission({
        sessionId: s.id,
        toolCall,
        options: [
          { kind: "allow_once", name: "Allow", optionId: "allow" },
          { kind: "reject_once", name: "Reject", optionId: "reject" },
        ],
      });
      const allowed = res.outcome.outcome === "selected" && res.outcome.optionId === "allow";
      let output = allowed ? "ok" : "denied";
      if (allowed && a.tool.command) output = execSync(a.tool.command, { cwd: s.cwd, encoding: "utf8", shell: "/bin/sh" });
      return this.update(s, { sessionUpdate: "tool_call_update", toolCallId: id, status: allowed ? "completed" : "failed", rawOutput: { output } });
    }
    if ("call" in a) {
      await this.callTool(s, a.call.tool, a.call.args);
      return;
    }
    if ("submit" in a) {
      let args = a.submit;
      if (args === "sample") {
        const tool = (await this.listTools(s)).find((t) => t.name === "submit_output");
        args = (tool ? sampleFor(tool.inputSchema as never) : {}) as Record<string, unknown>;
      }
      await this.callTool(s, "submit_output", args);
      return;
    }
    if ("run" in a) {
      const output = execSync(a.run, { cwd: s.cwd, encoding: "utf8", shell: "/bin/sh" });
      return this.update(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: output } });
    }
    if ("writeFile" in a) {
      const path = resolve(s.cwd, a.writeFile.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, a.writeFile.content);
      return;
    }
    if ("sleep" in a) return this.sleep(a.sleep, signal);
    if ("hang" in a) return this.sleep(24 * 3600_000, signal);
    if ("fail" in a) throw new Error(a.fail);
    if ("exit" in a) process.exit(a.exit);
    if ("setNext" in a) s.next = a.setNext;
  }
}

const stream = acp.ndJsonStream(Writable.toWeb(process.stdout) as WritableStream<Uint8Array>, Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>);
new acp.AgentSideConnection((conn) => new FakeAgent(conn), stream);
