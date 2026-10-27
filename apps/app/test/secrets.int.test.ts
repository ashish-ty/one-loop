import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let admin: Session;
beforeAll(async () => {
  h = await startHarness();
  admin = await h.login("github", "first-admin");
});
afterAll(async () => {
  await h.stop();
});

const KEY = "sk-ant-api03-very-secret-value-1234";

describe("Harness credentials", () => {
  it("stores a key encrypted and only ever shows its last 4 characters", async () => {
    const put = await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/anthropic", ...as(admin), payload: { key: KEY } });
    expect(put.statusCode).toBe(200);
    expect(put.body).not.toContain(KEY);

    const get = await h.app.inject({ method: "GET", url: "/api/admin/harness", ...as(admin) });
    expect(get.body).not.toContain(KEY);
    expect(get.json().credentials).toEqual([expect.objectContaining({ provider: "anthropic", last4: "1234", updatedByUsername: "first-admin", baseUrl: null })]);

    const { rows } = await h.pool.query("select value_enc from secrets");
    expect(rows[0].value_enc).not.toContain("very-secret");
    expect(await h.deps.secrets.reveal({ scope: "harness_credential", ownerId: null, name: "anthropic" })).toBe(KEY);
  });

  it("takes a base URL for an LLM gateway", async () => {
    const put = await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/openai", ...as(admin), payload: { key: "gateway-key-5678", baseUrl: "https://llm.example.com/v1" } });
    expect(put.statusCode).toBe(200);
    const get = await h.app.inject({ method: "GET", url: "/api/admin/harness", ...as(admin) });
    expect(get.json().credentials).toEqual(expect.arrayContaining([expect.objectContaining({ provider: "openai", baseUrl: "https://llm.example.com/v1", last4: "5678" })]));
  });

  it("refuses a value under 8 characters without echoing it", async () => {
    const res = await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/openrouter", ...as(admin), payload: { key: "short12" } });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain("short12");
  });

  it("replaces and deletes, auditing each change without the value", async () => {
    await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/anthropic", ...as(admin), payload: { key: "sk-ant-replaced-9999" } });
    const del = await h.app.inject({ method: "DELETE", url: "/api/admin/harness/credentials/openai", ...as(admin) });
    expect(del.statusCode).toBe(200);
    const audit = await h.app.inject({ method: "GET", url: "/api/admin/audit?recordType=secret", ...as(admin) });
    const events = audit.json().events as Array<{ action: string; details: Record<string, unknown> }>;
    expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(["secret.set", "secret.deleted"]));
    expect(events[0]!.details).toMatchObject({ name: expect.any(String), scope: "harness_credential" });
    expect(audit.body).not.toContain("replaced-9999");
    expect(audit.body).not.toContain(KEY);
  });

  it("is Admin-only", async () => {
    const builder = await h.member("a-builder", "builder");
    expect((await h.app.inject({ method: "GET", url: "/api/admin/harness", ...as(builder) })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/anthropic", ...as(builder), payload: { key: "12345678" } })).statusCode).toBe(403);
  });
});

describe("Harness and model settings", () => {
  it("sets the default and Grilling Harness and model, the Grilling cap, and the web tools switch", async () => {
    const res = await h.app.inject({
      method: "PATCH",
      url: "/api/admin/harness/settings",
      ...as(admin),
      payload: { defaultHarness: "opencode", defaultModel: "anthropic/claude-sonnet-5-5", grillingHarness: "claude-code", grillingModel: "claude-haiku-5-5", grillingCostCapUsd: 2, grillingTimeCapMinutes: 20, webToolsEnabled: false },
    });
    expect(res.statusCode).toBe(200);
    const get = await h.app.inject({ method: "GET", url: "/api/admin/harness", ...as(admin) });
    expect(get.json().settings).toEqual({ defaultHarness: "opencode", defaultModel: "anthropic/claude-sonnet-5-5", grillingHarness: "claude-code", grillingModel: "claude-haiku-5-5", grillingCostCapUsd: 2, grillingTimeCapMinutes: 20, webToolsEnabled: false });
  });

  it("refuses an unknown Harness", async () => {
    const res = await h.app.inject({ method: "PATCH", url: "/api/admin/harness/settings", ...as(admin), payload: { defaultHarness: "codex" } });
    expect(res.statusCode).toBe(400);
  });
});
