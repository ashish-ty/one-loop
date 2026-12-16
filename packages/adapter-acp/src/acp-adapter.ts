import type { ChildProcess, SpawnOptions } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import type { Launch, Profile } from "./profiles.js";
import { decide, type ToolCallInfo } from "./tools-rule.js";
import type { Adapter, AdapterEvent, CapabilityMatrix, SessionOpts, TurnInput } from "./types.js";

export type Spawner = (command: string, args: string[], opts: SpawnOptions & { env: Record<string, string> }) => ChildProcess;

interface SessionCtx {
  opts: SessionOpts;
  queue: AdapterEvent[];
  wake: (() => void) | null;
  inTurn: boolean;
}

/**
 * One generic ACP Adapter for every Harness. It speaks ACP over the Harness's
 * stdio, answers permission requests from the step's tools rule, and turns each
 * prompt into a stream of events that ends with the turn.
 */
export class AcpAdapter implements Adapter {
  private child: ChildProcess | null = null;
  private conn: acp.ClientSideConnection | null = null;
  private init: acp.InitializeResponse | null = null;
  private readonly sessions = new Map<string, SessionCtx>();
  private stderr = "";

  constructor(
    private readonly profile: Profile,
    private readonly launch: Launch,
    private readonly spawn: Spawner,
    private readonly cwd: string,
  ) {}

  /** The end of the Harness's stderr, for diagnostics. */
  get stderrTail(): string {
    return this.stderr;
  }

  get capabilities(): CapabilityMatrix {
    return this.profile.capabilities;
  }

  private async connection(): Promise<acp.ClientSideConnection> {
    if (this.conn && this.child && this.child.exitCode === null) return this.conn;
    for (const f of this.launch.files) {
      mkdirSync(dirname(f.path), { recursive: true });
      writeFileSync(f.path, f.content);
    }
    const child = this.spawn(this.launch.command, this.launch.args, { env: this.launch.env, cwd: this.cwd, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    child.stderr?.on("data", (c: Buffer) => (this.stderr = (this.stderr + c.toString()).slice(-(process.env.ONE_LOOP_HARNESS_DEBUG ? 200_000 : 8000))));
    child.on("exit", (code) => {
      for (const s of this.sessions.values()) {
        if (!s.inTurn) continue;
        this.push(s, { type: "turn_end", stopReason: "error", error: `the Harness exited (${code}): ${this.stderr.trim().split("\n").slice(-3).join(" ")}` });
      }
    });
    const stream = acp.ndJsonStream(Writable.toWeb(child.stdin!) as WritableStream<Uint8Array>, Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>);
    const conn = new acp.ClientSideConnection(() => this.client(), stream);
    this.conn = conn;
    this.init = await conn.initialize({ protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    return conn;
  }

  private push(s: SessionCtx, e: AdapterEvent): void {
    s.queue.push(e);
    s.wake?.();
  }

  private client(): acp.Client {
    return {
      sessionUpdate: async (n) => {
        const s = this.sessions.get(n.sessionId);
        if (s) this.push(s, { type: "update", update: n.update });
      },
      requestPermission: async (req) => {
        const s = this.sessions.get(req.sessionId);
        const call = this.permissionCall(req.toolCall);
        const d = !s ? { allow: false, reason: "unknown session" } : !call ? { allow: false, reason: "not a tool call one-loop can decide" } : decide(s.opts.tools, call, { webAccess: s.opts.webAccess });
        const title = call?.title ?? req.toolCall.title ?? "tool";
        if (s) this.push(s, { type: "permission", title, described: title, decision: d.allow ? "allow" : "deny", reason: d.reason });
        const option = req.options.find((o) => (d.allow ? o.kind === "allow_once" || o.kind === "allow_always" : o.kind === "reject_once" || o.kind === "reject_always"));
        if (!option) return { outcome: { outcome: "cancelled" } };
        return { outcome: { outcome: "selected", optionId: option.optionId } };
      },
    };
  }

  /** The tool call a permission request is about: the profile's reading, else ACP's own fields. */
  private permissionCall(toolCall: acp.RequestPermissionRequest["toolCall"]): ToolCallInfo | null {
    if (this.profile.permissionCall) return this.profile.permissionCall(toolCall);
    const meta = (toolCall._meta ?? {}) as { claudeCode?: { toolName?: string } };
    return { title: toolCall.title ?? "tool", kind: toolCall.kind, rawInput: toolCall.rawInput, name: meta.claudeCode?.toolName ?? null };
  }

  private mcp(opts: SessionOpts): acp.McpServer[] {
    if (this.profile.mcpOverAcp === false) return [];
    return opts.mcpServers.map((m) => ({ type: "http" as const, name: m.name, url: m.url, headers: Object.entries(m.headers).map(([name, value]) => ({ name, value })) }));
  }

  /** Adds the Harness's own stderr to an error, which is usually where the reason is. */
  private explain(e: unknown): Error {
    const detail = (e as { data?: unknown }).data;
    const tail = this.stderr.trim().split("\n").slice(-5).join(" | ");
    return new Error([(e as Error).message, detail ? JSON.stringify(detail) : "", tail ? `stderr: ${tail}` : ""].filter(Boolean).join(" — "));
  }

  async startSession(opts: SessionOpts): Promise<string> {
    const conn = await this.connection().catch((e: unknown) => {
      throw this.explain(e);
    });
    const res = await conn.newSession({ cwd: opts.cwd, mcpServers: this.mcp(opts), _meta: this.profile.sessionMeta(opts) }).catch((e: unknown) => {
      throw this.explain(e);
    });
    this.sessions.set(res.sessionId, { opts, queue: [], wake: null, inTurn: false });
    return res.sessionId;
  }

  async resumeSession(id: string, opts: SessionOpts): Promise<void> {
    const conn = await this.connection();
    if (!this.init?.agentCapabilities?.loadSession) throw new Error(`${this.profile.name} can't resume sessions`);
    const ctx: SessionCtx = { opts, queue: [], wake: null, inTurn: false };
    this.sessions.set(id, ctx);
    await conn.loadSession({ sessionId: id, cwd: opts.cwd, mcpServers: this.mcp(opts), _meta: this.profile.sessionMeta(opts) }).catch((e: unknown) => {
      throw this.explain(e);
    });
    ctx.queue.length = 0; // history replayed on load isn't new activity
  }

  async *prompt(id: string, turn: TurnInput): AsyncIterable<AdapterEvent> {
    const conn = await this.connection();
    const s = this.sessions.get(id);
    if (!s) throw new Error(`no session ${id}; start or resume it first`);
    s.queue.length = 0;
    s.inTurn = true;
    let done = false;
    conn
      .prompt({ sessionId: id, prompt: [{ type: "text", text: turn.text }] })
      .then((r) => this.push(s, { type: "turn_end", stopReason: r.stopReason }))
      .catch(async (e: unknown) => {
        // A dead Harness rejects the prompt before its exit event; say so rather than "connection closed".
        await new Promise((r) => setTimeout(r, 100));
        const code = this.child?.exitCode ?? null;
        const error = code !== null ? `the Harness exited (${code}): ${this.stderr.trim().split("\n").slice(-3).join(" ")}` : (e as Error).message;
        this.push(s, { type: "turn_end", stopReason: "error", error });
      });
    try {
      while (!done) {
        if (s.queue.length === 0) await new Promise<void>((r) => (s.wake = r));
        s.wake = null;
        while (s.queue.length) {
          const e = s.queue.shift()!;
          yield e;
          if (e.type === "turn_end") {
            done = true;
            break;
          }
        }
      }
    } finally {
      s.inTurn = false;
    }
  }

  async cancel(id: string): Promise<void> {
    await this.conn?.cancel({ sessionId: id });
  }

  async close(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.conn = null;
    if (!child || child.exitCode !== null) return;
    child.kill("SIGTERM");
    await new Promise<void>((r) => {
      const t = setTimeout(() => {
        child.kill("SIGKILL");
        r();
      }, 5000);
      child.on("exit", () => {
        clearTimeout(t);
        r();
      });
    });
  }
}
