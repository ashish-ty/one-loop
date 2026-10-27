import { describe, expect, it } from "vitest";
import { agentEnv, spawnAgent } from "../src/agent-process.js";

describe("agent processes", () => {
  it("never pass the gateway token or URL to the Harness", () => {
    const env = agentEnv({ PATH: "/bin", ONE_LOOP_GATEWAY_TOKEN: "secret", ONE_LOOP_GATEWAY_URL: "ws://x", KEEP: "1" }, { ANTHROPIC_BASE_URL: "http://proxy" });
    expect(env).toEqual({ PATH: "/bin", KEEP: "1", HOME: "/home/agent", ANTHROPIC_BASE_URL: "http://proxy" });
  });

  it("spawn as the current user outside a Run container", async () => {
    const child = spawnAgent("sh", ["-c", "echo ok"], { env: { PATH: process.env.PATH ?? "" }, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout?.on("data", (c: Buffer) => (out += c.toString()));
    await new Promise((r) => child.on("close", r));
    expect(out.trim()).toBe("ok");
  });
});
