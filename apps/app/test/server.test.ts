import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";

function webRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "web-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>one-loop</title><div id=root></div>");
  return dir;
}

describe("buildServer", () => {
  let close: (() => Promise<unknown>) | undefined;
  afterEach(async () => {
    await close?.();
  });

  it("answers /healthz with 200 when the database is reachable", async () => {
    const app = await buildServer({ webRoot: webRoot(), checkDatabase: async () => true });
    close = () => app.close();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
  });

  it("answers /healthz with 503 when the database is down", async () => {
    const app = await buildServer({ webRoot: webRoot(), checkDatabase: async () => false });
    close = () => app.close();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(503);
  });

  it("serves the SPA for unknown non-API paths so client routing works", async () => {
    const app = await buildServer({ webRoot: webRoot(), checkDatabase: async () => true });
    close = () => app.close();
    const res = await app.inject({ method: "GET", url: "/runs/abc" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("one-loop");
  });

  it("returns a JSON 404 for unknown API paths", async () => {
    const app = await buildServer({ webRoot: webRoot(), checkDatabase: async () => true });
    close = () => app.close();
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: "not_found" });
  });
});
