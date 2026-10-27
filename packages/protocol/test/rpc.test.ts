import { describe, expect, it } from "vitest";
import { RpcPeer } from "../src/rpc.js";

function pair() {
  const peers: { a?: RpcPeer; b?: RpcPeer } = {};
  peers.a = new RpcPeer((t) => void peers.b!.receive(t));
  peers.b = new RpcPeer((t) => void peers.a!.receive(t));
  return { a: peers.a, b: peers.b };
}

describe("RpcPeer", () => {
  it("answers requests and delivers notifications", async () => {
    const { a, b } = pair();
    b.onRequest("add", (p) => (p as number[]).reduce((x, y) => x + y, 0));
    const seen: unknown[] = [];
    b.onNotification("note", (p) => void seen.push(p));
    expect(await a.request("add", [1, 2, 3])).toBe(6);
    a.notify("note", { x: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([{ x: 1 }]);
  });

  it("returns errors for unknown methods and thrown handlers", async () => {
    const { a, b } = pair();
    b.onRequest("boom", () => {
      throw new Error("nope");
    });
    await expect(a.request("missing")).rejects.toThrow(/unknown method/);
    await expect(a.request("boom")).rejects.toThrow("nope");
  });

  it("times out and rejects pending calls on close", async () => {
    const a = new RpcPeer(() => undefined);
    await expect(a.request("x", undefined, 10)).rejects.toThrow(/timed out/);
    const p = a.request("y");
    a.close();
    await expect(p).rejects.toThrow(/closed/);
    await expect(a.request("z")).rejects.toThrow(/closed/);
  });

  it("ignores junk", async () => {
    const a = new RpcPeer(() => undefined);
    await a.receive("not json");
    await a.receive(JSON.stringify({ jsonrpc: "2.0", id: 99, result: 1 }));
  });
});
