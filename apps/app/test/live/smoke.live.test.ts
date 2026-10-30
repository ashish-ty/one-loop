import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startConformance, type Conformance } from "../conformance.js";
import { EVAL_MODEL } from "./eval-score.js";

/**
 * The nightly live-model smoke: a subset of conformance against a real provider, to catch
 * wire drift the fake model can't. CI-only key, main only; skipped without it.
 */
const KEY = process.env.LIVE_OPENROUTER_KEY;
const HARNESSES = (process.env.CONFORMANCE_HARNESSES ?? "claude-code,opencode").split(",");
const mcp = (h: string, tool: string) => (h === "claude-code" ? `mcp__one-loop__${tool}` : `one-loop_${tool}`);

let c: Conformance;
beforeAll(async () => {
  if (KEY) c = await startConformance({ liveKey: KEY });
}, 900_000);
afterAll(async () => {
  await c?.stop();
});

describe.skipIf(!KEY).each(HARNESSES)("%s against a live model", (harness) => {
  it("streams a turn, reports cost, and records submit_output", async () => {
    const r = await c.runner();
    try {
      const { ended, events } = await c.turn(
        r.owner,
        { harness, model: EVAL_MODEL, text: `Call the ${mcp(harness, "submit_output")} tool with answer set to the word PONG, then stop.`, outputFields: { answer: "string" } },
        300_000,
      );
      expect(ended.error).toBeNull();
      expect(events.map((e) => e.kind)).toContain("usage_update");
      expect(ended.costUsd).toBeGreaterThan(0);
      expect(String((ended.output as { answer?: string } | null)?.answer ?? "")).toMatch(/PONG/i);
    } finally {
      await r.stop();
    }
  }, 600_000);
});
