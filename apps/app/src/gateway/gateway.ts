import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import {
  CLOSE,
  controlParams,
  GATEWAY_PROTOCOL_VERSION,
  helloParams,
  OLDEST_ACCEPTED_PROTOCOL,
  RpcPeer,
  runnerEvent,
  type ControlParams,
  type Owner,
  type RunnerEvent,
} from "@one-loop/protocol";
import type { TokenStore } from "../tokens.js";
import type { EventSink } from "./sink.js";

export const GATEWAY_PATH = "/gateway";

const key = (o: Owner) => `${o.kind}:${o.id}`;

interface Conn {
  owner: Owner;
  ws: WebSocket;
  rpc: RpcPeer;
  protocolVersion: number;
}

export type EventListener = (owner: Owner, event: RunnerEvent) => void | Promise<void>;
export type ConnectionListener = (owner: Owner, connected: boolean) => void;

/**
 * The Run gateway: one WebSocket per Run container, JSON-RPC both ways. The runner
 * dials in with its per-container token; events are stored once each, in seq order,
 * and acknowledged, so a runner replays whatever an app restart lost.
 */
export class Gateway {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  private readonly conns = new Map<string, Conn>();

  /** How many runners are connected now, for the Admin status page. */
  get connectedCount(): number {
    return this.conns.size;
  }
  private readonly eventListeners: EventListener[] = [];
  private readonly connectionListeners: ConnectionListener[] = [];
  private readonly refusedListeners: Array<(owner: Owner, reason: string) => void> = [];

  constructor(
    private readonly tokens: TokenStore,
    private readonly sink: EventSink,
    /** Env the owner's Harness commands get (a Run's Run secrets), handed over at hello and never stored. */
    private readonly envFor: (owner: Owner) => Promise<Record<string, string>> = async () => ({}),
  ) {}

  onEvent(l: EventListener): void {
    this.eventListeners.push(l);
  }

  /** A runner refused for good: too old for this version. */
  onRefused(l: (owner: Owner, reason: string) => void): void {
    this.refusedListeners.push(l);
  }

  onConnection(l: ConnectionListener): void {
    this.connectionListeners.push(l);
  }

  attach(server: Server): void {
    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (!req.url?.startsWith(GATEWAY_PATH)) return;
      void this.upgrade(req, socket, head);
    });
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const raw = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const token = await this.tokens.verify(raw, "gateway").catch(() => null);
    if (!token) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.serve(ws, token.owner));
  }

  private serve(ws: WebSocket, owner: Owner): void {
    let conn: Conn | null = null;
    let chain = Promise.resolve();
    const rpc = new RpcPeer((text) => ws.readyState === ws.OPEN && ws.send(text));

    rpc.onRequest("hello", async (p) => {
      const hello = helloParams.parse(p);
      if (hello.owner.kind !== owner.kind || hello.owner.id !== owner.id) {
        ws.close(CLOSE.badToken, "token is for another owner");
        throw new Error("token is for another owner");
      }
      if (hello.protocolVersion < OLDEST_ACCEPTED_PROTOCOL) {
        setImmediate(() => ws.close(CLOSE.tooOld, "too old for this version"));
        for (const l of this.refusedListeners) l(owner, "too old for this version");
        throw new Error("too old for this version");
      }
      if (hello.protocolVersion > GATEWAY_PROTOCOL_VERSION) {
        setImmediate(() => ws.close(CLOSE.protocol, "newer than this gateway"));
        throw new Error("newer than this gateway");
      }
      const previous = this.conns.get(key(owner));
      if (previous && previous.ws !== ws) previous.ws.close(CLOSE.replaced, "replaced by a new connection");
      conn = { owner, ws, rpc, protocolVersion: hello.protocolVersion };
      this.conns.set(key(owner), conn);
      for (const l of this.connectionListeners) l(owner, true);
      return { lastSeq: await this.sink.lastSeq(owner), env: await this.envFor(owner) };
    });

    rpc.onNotification("event", (p) => {
      // One at a time, in arrival order: storage decides duplicates and gaps.
      chain = chain.then(async () => {
        if (!conn) return;
        const parsed = runnerEvent.safeParse(p);
        if (!parsed.success) return;
        const result = await this.sink.store(owner, parsed.data);
        if (result === "stored") for (const l of this.eventListeners) await Promise.resolve(l(owner, parsed.data)).catch((e: unknown) => console.error("event listener failed", e));
        rpc.notify("ack", { seq: result === "gap" ? await this.sink.lastSeq(owner) : parsed.data.seq });
      });
      return chain;
    });

    ws.on("message", (data) => void rpc.receive(data.toString()));
    ws.on("close", () => {
      rpc.close();
      if (conn && this.conns.get(key(owner))?.ws === ws) {
        this.conns.delete(key(owner));
        for (const l of this.connectionListeners) l(owner, false);
      }
    });
    ws.on("error", () => ws.close());
  }

  isConnected(owner: Owner): boolean {
    return this.conns.has(key(owner));
  }

  /** Sends a control call (prompt, cancel, interrupt, steer, resume, shutdown) to the owner's runner. */
  async control<T = unknown>(owner: Owner, params: ControlParams, timeoutMs = 30_000): Promise<T> {
    const conn = this.conns.get(key(owner));
    if (!conn) throw new Error(`no runner connected for ${key(owner)}`);
    return conn.rpc.request<T>("control", controlParams.parse(params), timeoutMs);
  }

  /** Resolves once the owner's runner has said hello, or rejects after the timeout. */
  waitForRunner(owner: Owner, timeoutMs: number): Promise<void> {
    if (this.isConnected(owner)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`runner for ${key(owner)} didn't connect`)), timeoutMs);
      const l: ConnectionListener = (o, up) => {
        if (up && key(o) === key(owner)) {
          clearTimeout(timer);
          this.connectionListeners.splice(this.connectionListeners.indexOf(l), 1);
          resolve();
        }
      };
      this.connectionListeners.push(l);
    });
  }

  close(owner: Owner, reason: string): void {
    this.conns.get(key(owner))?.ws.close(1000, reason);
  }

  async shutdown(): Promise<void> {
    for (const c of this.conns.values()) c.ws.terminate();
    this.conns.clear();
    await new Promise<void>((r) => this.wss.close(() => r()));
  }
}
