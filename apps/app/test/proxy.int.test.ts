import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeModel, type FakeModel } from "@one-loop/fake-model";
import { as, startHarness, type Harness } from "./harness.js";

let h: Harness;
let model: FakeModel;
let base: string;
const REAL_KEY = "sk-ant-real-admin-key-0001";
const OPENAI_KEY = "sk-openai-real-admin-key-0002";

beforeAll(async () => {
  h = await startHarness({ proxyRatePerMinute: 30 });
  model = await startFakeModel();
  const admin = await h.login("github", "first-admin");
  await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/anthropic", ...as(admin), payload: { key: REAL_KEY, baseUrl: model.url } });
  await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/openai", ...as(admin), payload: { key: OPENAI_KEY, baseUrl: `${model.url}/v1` } });
  await h.app.listen({ host: "127.0.0.1", port: 0 });
  base = `http://127.0.0.1:${(h.app.server.address() as AddressInfo).port}/proxy`;
});
afterAll(async () => {
  await model.stop();
  await h.stop();
});

const owner = (id: string) => ({ kind: "run" as const, id });
const anthropicCall = (token: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  fetch(`${base}/anthropic/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": token, "content-type": "application/json", "anthropic-version": "2023-06-01", ...headers },
    body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 50, messages: [{ role: "user", content: "hi" }], ...body }),
  });

describe("model proxy", () => {
  it("adds the real credential, passes anthropic-beta through, and never forwards the Run's token", async () => {
    const token = await h.deps.tokens.issue(owner("r1"), "proxy", { providers: ["anthropic"] });
    const res = await anthropicCall(token, {}, { "anthropic-beta": "context-1m-2025-08-07" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { content: Array<{ text: string }> }).content[0]!.text).toBe("fake reply");
    const seen = model.requests.at(-1)!;
    expect(seen.headers["x-api-key"]).toBe(REAL_KEY);
    expect(seen.headers["anthropic-beta"]).toBe("context-1m-2025-08-07");
    expect(JSON.stringify(seen.headers)).not.toContain(token);
  });

  it("also sends the key as a bearer to an Anthropic-compatible gateway, as OpenRouter requires", async () => {
    const token = await h.deps.tokens.issue(owner("r1b"), "proxy", { providers: ["anthropic"] });
    expect((await anthropicCall(token)).status).toBe(200);
    const seen = model.requests.at(-1)!;
    expect(seen.headers.authorization).toBe(`Bearer ${REAL_KEY}`);
    expect(seen.headers["x-api-key"]).toBe(REAL_KEY);
  });

  it("streams through unbuffered", async () => {
    const token = await h.deps.tokens.issue(owner("r2"), "proxy", { providers: ["anthropic"] });
    model.script([{ content: [{ type: "text", text: "one two three four five six" }], chunkDelayMs: 150 }]);
    const t0 = Date.now();
    const res = await anthropicCall(token, { stream: true });
    const reader = res.body!.getReader();
    const first = await reader.read();
    const firstAt = Date.now() - t0;
    let text = new TextDecoder().decode(first.value);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    const total = Date.now() - t0;
    expect(text).toContain("message_stop");
    expect(firstAt).toBeLessThan(total - 600);
  });

  it("forwards OpenAI-compatible calls with a bearer credential", async () => {
    const token = await h.deps.tokens.issue(owner("r3"), "proxy", { providers: ["openai"] });
    const res = await fetch(`${base}/openai/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "gpt", messages: [{ role: "user", content: "hi" }] }) });
    expect(res.status).toBe(200);
    expect(model.requests.at(-1)!.headers.authorization).toBe(`Bearer ${OPENAI_KEY}`);
  });

  it("gives a clear error for revoked, unknown and out-of-scope tokens", async () => {
    const token = await h.deps.tokens.issue(owner("r4"), "proxy", { providers: ["anthropic"], models: ["claude-haiku-5-5"] });
    const wrongModel = await anthropicCall(token);
    expect(wrongModel.status).toBe(403);
    expect(await wrongModel.text()).toMatch(/may not use the model claude-sonnet-5-5/);
    const wrongProvider = await fetch(`${base}/openai/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" });
    expect(wrongProvider.status).toBe(403);
    await h.deps.tokens.revoke(owner("r4"), "proxy", "the Run hit its cost Stop rule");
    const revoked = await anthropicCall(token, { model: "claude-haiku-5-5" });
    expect(revoked.status).toBe(401);
    expect(await revoked.text()).toMatch(/cost Stop rule/);
    const unknown = await anthropicCall("olp_nope");
    expect(unknown.status).toBe(401);
    expect(await unknown.text()).toMatch(/unknown token/);
  });

  it("explains a missing credential, without inviting retries, and counts it for the status page", async () => {
    const before = h.deps.proxyMetrics.errors;
    const token = await h.deps.tokens.issue(owner("r5"), "proxy", { providers: ["openrouter"] });
    const res = await fetch(`${base}/openrouter/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" });
    // Harnesses retry 5xx with backoff, which would leave a turn spinning on a setting only an Admin can fix.
    expect(res.status).toBe(403);
    expect(await res.text()).toMatch(/Admin → Harnesses and models/);
    expect(h.deps.proxyMetrics.errors).toBe(before + 1);
  });

  it("meters the provider's own charge onto the token's Conversation, streamed or not", async () => {
    const admin = await h.login("github", "first-admin");
    const created = await h.app.inject({ method: "POST", url: "/api/conversations", ...as(admin), payload: {} });
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().conversation.id as string;
    // Claude Code's own (inflated) estimate for a non-Claude model, already recorded for its session.
    await h.pool.query(`update conversations set session_costs = '{"s1": 2.6}', cost_usd = 2.6 where id = $1`, [id]);
    const token = await h.deps.tokens.issue({ kind: "grilling", id }, "proxy", { providers: ["anthropic", "openai"] });
    model.script([{ content: [{ type: "text", text: "one" }], costUsd: 0.1 }, { content: [{ type: "text", text: "two" }], costUsd: 0.05 }, { content: [{ type: "text", text: "three" }], costUsd: 0.02 }]);
    await (await anthropicCall(token)).text();
    await (await anthropicCall(token, { stream: true })).text();
    await (await fetch(`${base}/openai/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ model: "m", stream: true, stream_options: { include_usage: true }, messages: [{ role: "user", content: "hi" }] }) })).text();
    let row = { cost_usd: 2.6, session_costs: {} as Record<string, number> };
    for (let i = 0; i < 40 && Math.abs(row.cost_usd - 0.17) > 1e-9; i++) {
      await new Promise((r) => setTimeout(r, 50));
      row = (await h.pool.query("select cost_usd, session_costs from conversations where id = $1", [id])).rows[0];
    }
    // The metered charge is the cost of record; the Harness's estimate is kept but no longer counted.
    expect(row.cost_usd).toBeCloseTo(0.17);
    expect(row.session_costs).toMatchObject({ s1: 2.6, proxy: expect.closeTo(0.17) });
  });

  it("rate-limits per token", async () => {
    const token = await h.deps.tokens.issue(owner("r6"), "proxy", { providers: ["anthropic"] });
    const statuses: number[] = [];
    for (let i = 0; i < 35; i++) statuses.push((await anthropicCall(token)).status);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    const other = await h.deps.tokens.issue(owner("r7"), "proxy", { providers: ["anthropic"] });
    expect((await anthropicCall(other)).status).toBe(200);
  });

  it("counts an unreachable provider as an error", async () => {
    const admin = await h.login("github", "first-admin");
    await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/vertex", ...as(admin), payload: { key: "vertex-gateway-key", baseUrl: "http://127.0.0.1:1" } });
    const token = await h.deps.tokens.issue(owner("r8"), "proxy", { providers: ["vertex"] });
    const res = await fetch(`${base}/vertex/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" });
    expect(res.status).toBe(502);
    expect(h.deps.proxyMetrics.lastError?.message).toMatch(/unreachable/);
  });
});
