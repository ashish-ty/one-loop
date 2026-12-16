import { PassThrough } from "node:stream";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { addMeteredCost, CostMeter, METERED_KEY, nativeBudgetUsd, totalCost } from "../src/proxy/cost-meter.js";
import { costIn, CostTap, meterResponse } from "../src/proxy/cost-tap.js";

/** What OpenRouter's Anthropic-style endpoint really sends (trimmed from a live call). */
const ANTHROPIC_JSON = JSON.stringify({ id: "msg_1", type: "message", usage: { input_tokens: 32, output_tokens: 20, cost: 0.00001008, is_byok: false } });
const ANTHROPIC_SSE = [
  'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_2","usage":{"input_tokens":0,"output_tokens":0}}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","usage":{"input_tokens":32,"output_tokens":20,"cost":0.00001008}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
].join("");
const OPENAI_SSE = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":1,"cost":0.0042}}\n\ndata: [DONE]\n\n';

function tapAll(kind: "json" | "sse", text: string, chunkSize: number): number | null {
  const tap = new CostTap(kind);
  for (let i = 0; i < text.length; i += chunkSize) tap.push(text.slice(i, i + chunkSize));
  return tap.end();
}

describe("costIn", () => {
  it("reads usage.cost at the top level or inside a message", () => {
    expect(costIn({ usage: { cost: 0.5 } })).toBe(0.5);
    expect(costIn({ message: { usage: { cost: 0.25 } } })).toBe(0.25);
  });

  it("is null when there is no usable cost", () => {
    for (const v of [null, "x", {}, { usage: {} }, { usage: { cost: "1" } }, { usage: { cost: -1 } }, { usage: { cost: Number.NaN } }]) expect(costIn(v)).toBeNull();
  });
});

describe("CostTap", () => {
  it("finds the cost in a JSON body", () => {
    expect(tapAll("json", ANTHROPIC_JSON, 7)).toBeCloseTo(0.00001008);
  });

  it("finds the cost in an Anthropic stream, however it is chunked", () => {
    for (const size of [1, 13, 4096]) expect(tapAll("sse", ANTHROPIC_SSE, size)).toBeCloseTo(0.00001008);
  });

  it("finds the cost in an OpenAI-style stream's final chunk", () => {
    expect(tapAll("sse", OPENAI_SSE, 5)).toBeCloseTo(0.0042);
  });

  it("is null when the provider reports no cost, and survives garbage", () => {
    expect(tapAll("json", '{"usage":{"input_tokens":1}}', 3)).toBeNull();
    expect(tapAll("json", "{not json", 3)).toBeNull();
    expect(tapAll("sse", "data: {oops\n\ndata: [DONE]\n\n", 2)).toBeNull();
  });
});

describe("meterResponse", () => {
  const response = (headers: Record<string, string>) => Object.assign(new PassThrough(), { headers, statusCode: 200 });
  const metered = (res: ReturnType<typeof response>) => new Promise<number | null>((resolve) => meterResponse(res, resolve));

  it("meters a gzipped JSON response", async () => {
    const res = response({ "content-type": "application/json", "content-encoding": "gzip" });
    const got = metered(res);
    res.end(gzipSync(ANTHROPIC_JSON));
    expect(await got).toBeCloseTo(0.00001008);
  });

  it("meters a plain event stream", async () => {
    const res = response({ "content-type": "text/event-stream" });
    const got = metered(res);
    res.write(ANTHROPIC_SSE.slice(0, 100));
    res.end(ANTHROPIC_SSE.slice(100));
    expect(await got).toBeCloseTo(0.00001008);
  });

  it("reports null for other content types and failed responses", async () => {
    const html = response({ "content-type": "text/html" });
    const a = metered(html);
    html.end("<p>usage cost 1</p>");
    expect(await a).toBeNull();
    const failed = Object.assign(response({ "content-type": "application/json" }), { statusCode: 500 });
    const b = metered(failed);
    failed.end('{"usage":{"cost":1}}');
    expect(await b).toBeNull();
  });
});

describe("metered accounting", () => {
  it("adds metered cost under its own key, without changing the input", () => {
    const before = { s1: 2.6 };
    const after = addMeteredCost(addMeteredCost(before, 0.1), 0.05);
    expect(after).toEqual({ s1: 2.6, [METERED_KEY]: expect.closeTo(0.15) });
    expect(before).toEqual({ s1: 2.6 });
  });

  it("is the metered cost once there is one, else the Harness sessions' sum", () => {
    expect(totalCost({ s1: 2.6, s2: 0.4 })).toBeCloseTo(3);
    expect(totalCost({ s1: 2.6, s2: 0.4, [METERED_KEY]: 0.15 })).toBeCloseTo(0.15);
    expect(totalCost({})).toBe(0);
  });
});

describe("nativeBudgetUsd", () => {
  it("passes Claude Code's own budget only where its estimate is right: Claude models", () => {
    expect(nativeBudgetUsd(null, 3)).toBe(3);
    expect(nativeBudgetUsd("claude-sonnet-5-5", 3)).toBe(3);
    expect(nativeBudgetUsd("anthropic/claude-opus-5-5", 3)).toBe(3);
    expect(nativeBudgetUsd("deepseek/deepseek-v4-flash", 3)).toBeUndefined();
  });
});

describe("CostMeter", () => {
  it("hands each owner's cost to the handler for its kind, and ignores others", async () => {
    const meter = new CostMeter();
    const seen: Array<[string, number]> = [];
    meter.on("grilling", async (id, usd) => void seen.push([id, usd]));
    await meter.record({ kind: "grilling", id: "c1" }, 0.2);
    await meter.record({ kind: "build", id: "b1" }, 0.3);
    expect(seen).toEqual([["c1", 0.2]]);
  });

  it("logs a failing handler instead of throwing into the proxy", async () => {
    const meter = new CostMeter();
    meter.on("run", async () => {
      throw new Error("db down");
    });
    await expect(meter.record({ kind: "run", id: "r1" }, 0.1)).resolves.toBeUndefined();
  });
});
