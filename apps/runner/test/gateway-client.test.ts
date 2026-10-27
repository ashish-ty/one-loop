import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GatewayClient } from "../src/gateway-client.js";

describe("GatewayClient offline", () => {
  it("numbers events, keeps them until acked, and persists its counter", async () => {
    const stateFile = join(mkdtempSync(join(tmpdir(), "runner-")), "state.json");
    const c = new GatewayClient({ url: "ws://127.0.0.1:1/gateway", token: "t", owner: { kind: "run", id: "r" }, runnerVersion: "t", stateFile });
    expect(c.emit("a", {})).toBe(1);
    expect(c.emit("b", {})).toBe(2);
    expect(c.pending).toBe(2);
    expect(c.connected).toBe(false);
    await expect(c.flush(20)).rejects.toThrow(/not acknowledged/);
    const again = new GatewayClient({ url: "ws://127.0.0.1:1/gateway", token: "t", owner: { kind: "run", id: "r" }, runnerVersion: "t", stateFile });
    expect(again.emit("c", {})).toBe(3);
  });

  it("flushes at once with nothing pending, and stops cleanly", async () => {
    const c = new GatewayClient({ url: "ws://127.0.0.1:1/gateway", token: "t", owner: { kind: "run", id: "r" }, runnerVersion: "t", minBackoffMs: 10 });
    await c.flush();
    c.start();
    await new Promise((r) => setTimeout(r, 50));
    c.stop();
    expect(c.connected).toBe(false);
  });
});
