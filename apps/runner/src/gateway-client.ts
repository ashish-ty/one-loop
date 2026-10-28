import { existsSync, readFileSync, writeFileSync } from "node:fs";
import WebSocket from "ws";
import { redactDeep } from "@one-loop/domain";
import { CLOSE, controlParams, GATEWAY_PROTOCOL_VERSION, helloResult, RpcPeer, type ControlParams, type Owner, type RunnerEvent } from "@one-loop/protocol";

export interface GatewayClientOptions {
  url: string;
  token: string;
  owner: Owner;
  runnerVersion: string;
  protocolVersion?: number;
  /** Keeps the seq counter across runner restarts (the session volume). */
  stateFile?: string;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** Other values the agent can see (its proxy token), scrubbed from events with the Run secrets. */
  visibleSecrets?: string[];
}

export type ControlHandler = (params: ControlParams) => Promise<unknown> | unknown;

/**
 * The runner's side of the gateway. Every event gets the next seq and stays in the
 * outbox until acknowledged; on reconnect the gateway says what it has, and the
 * rest is sent again. Reconnects forever with backoff, unless the gateway says
 * the runner is too old or its token is no good.
 */
export class GatewayClient {
  private ws: WebSocket | null = null;
  private rpc: RpcPeer | null = null;
  private nextSeq = 1;
  private readonly outbox: RunnerEvent[] = [];
  private ready = false;
  private stopped = false;
  private backoff: number;
  private controlHandler: ControlHandler = () => {
    throw new Error("no control handler");
  };
  private readonly ackWaiters: Array<{ seq: number; resolve: () => void }> = [];
  private fatal: ((reason: string) => void) | null = null;
  lastCloseReason = "";
  /** Run secrets from hello: env for Harness commands, held in memory only. */
  private runEnv: Record<string, string> = {};

  constructor(private readonly opts: GatewayClientOptions) {
    this.backoff = opts.minBackoffMs ?? 250;
    if (opts.stateFile && existsSync(opts.stateFile)) {
      const saved = JSON.parse(readFileSync(opts.stateFile, "utf8")) as { nextSeq?: number };
      this.nextSeq = saved.nextSeq ?? 1;
    }
  }

  onControl(handler: ControlHandler): void {
    this.controlHandler = handler;
  }

  /** Called once if the gateway refuses this runner for good (too old, bad token). */
  onFatal(handler: (reason: string) => void): void {
    this.fatal = handler;
  }

  get connected(): boolean {
    return this.ready;
  }

  get env(): Record<string, string> {
    return { ...this.runEnv };
  }

  get pending(): number {
    return this.outbox.length;
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  emit(kind: string, payload: unknown): number {
    // Nothing the agent can see leaves the container unscrubbed; the app scrubs again on arrival.
    const scrubbed = redactDeep(payload, [...Object.values(this.runEnv), ...(this.opts.visibleSecrets ?? [])]);
    const event: RunnerEvent = { seq: this.nextSeq++, kind, payload: scrubbed, at: new Date().toISOString() };
    this.saveState();
    this.outbox.push(event);
    if (this.ready) this.rpc?.notify("event", event);
    return event.seq;
  }

  /** Resolves once every event emitted so far is acknowledged. */
  flush(timeoutMs = 30_000): Promise<void> {
    const target = this.nextSeq - 1;
    if (this.outbox.length === 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("events not acknowledged in time")), timeoutMs);
      this.ackWaiters.push({
        seq: target,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      });
    });
  }

  stop(): void {
    this.stopped = true;
    this.ready = false;
    this.ws?.close(1000, "runner stopping");
  }

  private saveState(): void {
    if (this.opts.stateFile) writeFileSync(this.opts.stateFile, JSON.stringify({ nextSeq: this.nextSeq }));
  }

  private connect(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.opts.url, { headers: { authorization: `Bearer ${this.opts.token}` }, handshakeTimeout: 10_000 });
    this.ws = ws;
    const rpc = new RpcPeer((text) => ws.readyState === WebSocket.OPEN && ws.send(text));
    this.rpc = rpc;
    rpc.onNotification("ack", (p) => this.ack((p as { seq: number }).seq));
    rpc.onRequest("control", (p) => this.controlHandler(controlParams.parse(p)));

    ws.on("open", () => {
      void (async () => {
        try {
          const { lastSeq, env } = helloResult.parse(
            await rpc.request("hello", {
              protocolVersion: this.opts.protocolVersion ?? GATEWAY_PROTOCOL_VERSION,
              runnerVersion: this.opts.runnerVersion,
              owner: this.opts.owner,
            }),
          );
          this.runEnv = env;
          this.backoff = this.opts.minBackoffMs ?? 250;
          // A fresh container (after a pause) continues the Run's numbering.
          if (lastSeq >= this.nextSeq) {
            this.nextSeq = lastSeq + 1;
            this.saveState();
          }
          this.ack(lastSeq);
          this.ready = true;
          for (const e of [...this.outbox]) rpc.notify("event", e);
        } catch {
          // the close handler deals with refusals
        }
      })();
    });
    ws.on("message", (data) => void rpc.receive(data.toString()));
    ws.on("unexpected-response", (_req, res) => {
      this.lastCloseReason = `HTTP ${res.statusCode}`;
      if (res.statusCode === 401) this.giveUp("the gateway refused this runner's token");
      ws.terminate();
    });
    ws.on("close", (code, reason) => {
      this.ready = false;
      rpc.close();
      this.lastCloseReason = reason.toString() || this.lastCloseReason;
      if (code === CLOSE.tooOld || code === CLOSE.badToken) return this.giveUp(this.lastCloseReason);
      if (code === CLOSE.replaced) return;
      this.retry();
    });
    ws.on("error", () => undefined);
  }

  private giveUp(reason: string): void {
    this.stopped = true;
    this.fatal?.(reason);
    this.fatal = null;
  }

  private retry(): void {
    if (this.stopped) return;
    const wait = this.backoff;
    this.backoff = Math.min(this.backoff * 2, this.opts.maxBackoffMs ?? 5000);
    setTimeout(() => this.connect(), wait).unref();
  }

  private ack(seq: number): void {
    while (this.outbox.length && this.outbox[0]!.seq <= seq) this.outbox.shift();
    for (const w of [...this.ackWaiters]) {
      if (w.seq <= seq) {
        this.ackWaiters.splice(this.ackWaiters.indexOf(w), 1);
        w.resolve();
      }
    }
  }
}
