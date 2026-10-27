import { parseRpc, type JsonRpcMessage } from "./gateway.js";

type Handler = (params: unknown) => unknown;

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** JSON-RPC 2.0 over any text transport. Both the runner and the gateway use one per socket. */
export class RpcPeer {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private readonly requestHandlers = new Map<string, Handler>();
  private readonly notificationHandlers = new Map<string, Handler>();
  private closed = false;

  constructor(private readonly send: (text: string) => void) {}

  onRequest(method: string, handler: Handler): this {
    this.requestHandlers.set(method, handler);
    return this;
  }

  onNotification(method: string, handler: Handler): this {
    this.notificationHandlers.set(method, handler);
    return this;
  }

  request<T>(method: string, params?: unknown, timeoutMs = 30_000): Promise<T> {
    if (this.closed) return Promise.reject(new RpcError(-32000, "connection closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RpcError(-32001, `${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  notify(method: string, params?: unknown): void {
    if (!this.closed) this.send(JSON.stringify({ jsonrpc: "2.0", method, params }));
  }

  async receive(text: string): Promise<void> {
    const msg: JsonRpcMessage | null = parseRpc(text);
    if (!msg) return;
    if ("id" in msg && ("result" in msg || "error" in msg) && !("method" in msg)) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new RpcError(msg.error.code, msg.error.message));
      else p.resolve(msg.result);
      return;
    }
    if (!("method" in msg)) return;
    if ("id" in msg) {
      const handler = this.requestHandlers.get(msg.method);
      try {
        if (!handler) throw new RpcError(-32601, `unknown method ${msg.method}`);
        const result = await handler(msg.params);
        this.send(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: result ?? null }));
      } catch (error) {
        const code = error instanceof RpcError ? error.code : -32603;
        this.send(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code, message: (error as Error).message } }));
      }
      return;
    }
    await this.notificationHandlers.get(msg.method)?.(msg.params);
  }

  close(): void {
    this.closed = true;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new RpcError(-32000, "connection closed"));
    }
    this.pending.clear();
  }
}
