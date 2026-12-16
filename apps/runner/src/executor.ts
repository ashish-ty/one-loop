import { AcpAdapter, OneLoopTools, profileFor, type Adapter, type AdapterEvent, type LaunchContext, type Spawner } from "@one-loop/adapter-acp";
import type { GatedAction } from "@one-loop/domain";
import { turnSpecSchema, type TurnEnded, type TurnSpec, type TurnSpecParsed } from "@one-loop/protocol";
import { agentEnv } from "./agent-process.js";

/** Harnesses that read one-loop's MCP server from their own config and re-list its tools only when told. */
const TOOLS_FROM_CONFIG = new Set(["opencode", "pi"]);

export type Emit = (kind: string, payload: unknown) => void;

export interface ExecutorOptions {
  emit: Emit;
  spawn: Spawner;
  launch: Omit<LaunchContext, "model">;
  /** Run secrets for the env of the Harness and the commands it spawns; the profile's own env wins. */
  runEnv?: () => Record<string, string>;
  /** Builds an Adapter; tests swap in their own launch. */
  makeAdapter?: (harness: string, model: string | null, cwd: string) => Adapter;
}

const nudgeText = (error: string | null) =>
  `You ended your turn without a valid submit_output call${error ? ` (${error})` : ""}. Call submit_output now with every required field, then end your turn.`;

/**
 * Plays prompt turns for the app, one at a time: sessions are started or resumed by
 * key, every Harness update streams to the gateway, and a turn that ends without a
 * valid submit_output gets exactly one nudge. The result is a turn_ended event.
 */
export class TurnExecutor {
  private readonly adapters = new Map<string, Adapter>();
  private readonly sessions = new Map<string, { adapter: Adapter; id: string }>();
  readonly tools = new OneLoopTools();
  private current: { spec: TurnSpecParsed; sessionId: string | null; adapter: Adapter | null; cancelled?: boolean } | null = null;
  private running: Promise<void> | null = null;

  constructor(private readonly opts: ExecutorOptions) {}

  async start(): Promise<void> {
    await this.tools.start();
  }

  async stop(): Promise<void> {
    for (const a of this.adapters.values()) await a.close().catch(() => undefined);
    await this.tools.stop();
  }

  get busy(): boolean {
    return this.current !== null;
  }

  private adapterFor(harness: string, model: string | null, cwd: string): Adapter {
    const key = `${harness}|${model ?? ""}`;
    let a = this.adapters.get(key);
    if (!a) {
      a = this.opts.makeAdapter?.(harness, model, cwd) ?? (() => {
        const profile = profileFor(harness);
        const launch = profile.launch({ ...this.opts.launch, model, mcpServers: [this.tools.descriptor] });
        if (process.env.ONE_LOOP_HARNESS_DEBUG) this.opts.emit("harness_launch", { harness, command: launch.command, args: launch.args, config: launch.env.OPENCODE_CONFIG_CONTENT ?? null });
        return new AcpAdapter(profile, { ...launch, env: agentEnv(process.env, { ...this.opts.runEnv?.(), ...launch.env }) }, this.opts.spawn, cwd);
      })();
      this.adapters.set(key, a);
    }
    return a;
  }

  /** Accepts a turn and plays it in the background; returns at once. */
  prompt(raw: TurnSpec): { accepted: true } {
    if (this.current) throw new Error("a turn is already running");
    const spec = turnSpecSchema.parse(raw);
    this.current = { spec, sessionId: null, adapter: null };
    this.running = this.play(spec).finally(() => {
      this.current = null;
    });
    return { accepted: true };
  }

  async cancel(): Promise<{ cancelled: boolean }> {
    const c = this.current;
    if (!c) return { cancelled: false };
    c.cancelled = true;
    // Before its session exists the turn hasn't been prompted; play() ends it as cancelled.
    if (c.adapter && c.sessionId) await c.adapter.cancel(c.sessionId);
    return { cancelled: true };
  }

  /** Resolves when the current turn, if any, has ended. */
  async idle(): Promise<void> {
    await this.running;
  }

  private async play(spec: TurnSpecParsed): Promise<void> {
    const { emit } = this.opts;
    const result: TurnEnded = { turnId: spec.turnId, sessionKey: spec.sessionKey, sessionId: null, stopReason: "error", error: null, output: null, outputError: null, nudged: false, proposals: [], question: null, costUsd: null };
    try {
      const adapter = this.adapterFor(spec.harness, spec.model, spec.cwd);
      const sessionOpts = { cwd: spec.cwd, model: spec.model, tools: spec.tools, webAccess: spec.webAccess, mcpServers: [this.tools.descriptor], maxBudgetUsd: spec.maxBudgetUsd };
      let sessionId = this.sessions.get(spec.sessionKey)?.id ?? null;
      if (!sessionId && spec.resumeSessionId) {
        await adapter.resumeSession(spec.resumeSessionId, sessionOpts);
        sessionId = spec.resumeSessionId;
      }
      if (!sessionId) sessionId = await adapter.startSession(sessionOpts);
      this.sessions.set(spec.sessionKey, { adapter, id: sessionId });
      this.current!.adapter = adapter;
      this.current!.sessionId = sessionId;
      result.sessionId = sessionId;
      emit("turn_started", { turnId: spec.turnId, sessionKey: spec.sessionKey, sessionId });
      if (this.current!.cancelled) {
        result.stopReason = "cancelled";
        emit("turn_ended", result);
        return;
      }

      this.tools.beginTurn({ outputFields: spec.outputFields, gated: spec.gated as GatedAction[], askMember: spec.askMember });
      // Harnesses that take one-loop's tools from config (opencode, Pi) cache the list; wait until they've re-read it.
      if (TOOLS_FROM_CONFIG.has(spec.harness)) await this.tools.waitUntilListed(5000);
      let end = await this.stream(adapter, sessionId, spec.text, spec.turnId, result);
      const needsOutput = Object.keys(spec.outputFields).length > 0;
      if (needsOutput && end === "end_turn" && !this.tools.result.output && !this.tools.result.question) {
        const error = this.tools.result.outputError;
        this.tools.beginNudge();
        result.nudged = true;
        emit("output_nudge", { turnId: spec.turnId, error });
        end = await this.stream(adapter, sessionId, nudgeText(error), spec.turnId, result);
      }
      const rec = this.tools.result;
      Object.assign(result, { stopReason: end, output: rec.output, outputError: rec.output ? null : (rec.outputError ?? (needsOutput && end === "end_turn" && !rec.question ? "no submit_output call" : null)), proposals: rec.proposals, question: rec.question });
    } catch (error) {
      result.error = (error as Error).message;
    }
    if (process.env.ONE_LOOP_HARNESS_DEBUG) emit("harness_stderr", { turnId: spec.turnId, stderr: this.sessions.get(spec.sessionKey)?.adapter.stderrTail ?? "" });
    emit("turn_ended", result);
  }

  private async stream(adapter: Adapter, sessionId: string, text: string, turnId: string, result: TurnEnded): Promise<string> {
    let stop = "error";
    for await (const e of adapter.prompt(sessionId, { text }) as AsyncIterable<AdapterEvent>) {
      if (e.type === "update") {
        if (e.update.sessionUpdate === "usage_update" && e.update.cost) result.costUsd = e.update.cost.amount;
        // The session goes with each update: a Pass may have side sessions (Judges) whose costs add up separately.
        this.opts.emit(e.update.sessionUpdate, { turnId, sessionId, update: e.update });
      } else if (e.type === "permission") {
        this.opts.emit("permission_answered", { turnId, tool: e.title, decision: e.decision, reason: e.reason });
      } else {
        stop = e.stopReason;
        if (e.error) result.error = e.error;
      }
    }
    return stop;
  }
}
