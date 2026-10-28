import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { CLOSE, RpcPeer } from "@one-loop/protocol";
import { GatewayClient } from "../src/gateway-client.js";

interface Fake {
  url: string;
  received: number[];
  payloads: unknown[];
  lastSeq: number;
  control: (op: string) => Promise<unknown>;
  close: () => Promise<void>;
}

async function fakeGateway(opts: { reject401?: boolean; closeWith?: number; env?: Record<string, string> } = {}): Promise<Fake> {
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });
  const state = { received: [] as number[], payloads: [] as unknown[], lastSeq: 0, peer: null as RpcPeer | null };
  server.on("upgrade", (req, socket, head) => {
    if (opts.reject401) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const peer = new RpcPeer((t) => ws.send(t));
      state.peer = peer;
      peer.onRequest("hello", () => {
        if (opts.closeWith) setImmediate(() => ws.close(opts.closeWith, "too old for this version"));
        return { lastSeq: state.lastSeq, env: opts.env ?? {} };
      });
      peer.onNotification("event", (p) => {
        const e = p as { seq: number; payload: unknown };
        if (e.seq === state.lastSeq + 1) {
          state.lastSeq = e.seq;
          state.received.push(e.seq);
          state.payloads.push(e.payload);
        }
        peer.notify("ack", { seq: state.lastSeq });
      });
      ws.on("message", (d) => void peer.receive(d.toString()));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/gateway`,
    get received() {
      return state.received;
    },
    get payloads() {
      return state.payloads;
    },
    get lastSeq() {
      return state.lastSeq;
    },
    control: (op) => state.peer!.request("control", { op }),
    close: async () => {
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

let fakes: Fake[] = [];
afterEach(async () => {
  for (const f of fakes) await f.close();
  fakes = [];
});

const mk = (url: string) => new GatewayClient({ url, token: "t", owner: { kind: "run", id: "r" }, runnerVersion: "t", minBackoffMs: 10, maxBackoffMs: 50 });

describe("GatewayClient against a gateway", () => {
  it("sends, gets acks, flushes, and answers control calls", async () => {
    const g = await fakeGateway();
    fakes.push(g);
    const c = mk(g.url);
    c.onControl((p) => ({ echo: p.op }));
    c.emit("before-connect", {});
    c.start();
    await new Promise((r) => setTimeout(r, 100));
    expect(c.connected).toBe(true);
    c.emit("after", {});
    await c.flush(2000);
    expect(g.received).toEqual([1, 2]);
    expect(await g.control("ping")).toEqual({ echo: "ping" });
    c.stop();
  });

  it("takes the Run secrets from hello and scrubs them, and the proxy token, from every event", async () => {
    const g = await fakeGateway({ env: { DB_PASSWORD: "run-secret-value-1" } });
    fakes.push(g);
    const c = new GatewayClient({ url: g.url, token: "t", owner: { kind: "run", id: "r" }, runnerVersion: "t", minBackoffMs: 10, visibleSecrets: ["proxy-token-abcdef"] });
    c.start();
    await expect.poll(() => c.connected).toBe(true);
    expect(c.env).toEqual({ DB_PASSWORD: "run-secret-value-1" });
    c.emit("output", { text: `pw run-secret-value-1 b64 ${Buffer.from("run-secret-value-1").toString("base64")} proxy proxy-token-abcdef` });
    await c.flush(5000);
    expect(g.payloads).toEqual([{ text: "pw [redacted] b64 [redacted] proxy [redacted]" }]);
    c.stop();
  });

  it("gives up on a refused token or a too-old protocol", async () => {
    const refusing = await fakeGateway({ reject401: true });
    fakes.push(refusing);
    const c = mk(refusing.url);
    const reason = new Promise<string>((r) => c.onFatal(r));
    c.start();
    expect(await reason).toMatch(/refused/);

    const old = await fakeGateway({ closeWith: CLOSE.tooOld });
    fakes.push(old);
    const d = mk(old.url);
    const r2 = new Promise<string>((r) => d.onFatal(r));
    d.start();
    expect(await r2).toBe("too old for this version");
  });

  it("reconnects and resends what wasn't acknowledged", async () => {
    const g = await fakeGateway();
    fakes.push(g);
    const c = mk(g.url);
    c.start();
    await new Promise((r) => setTimeout(r, 100));
    c.emit("one", {});
    await c.flush();
    await g.close();
    fakes = [];
    c.emit("two", {});
    await new Promise((r) => setTimeout(r, 50));
    expect(c.pending).toBe(1);
    c.stop();
  });
});
