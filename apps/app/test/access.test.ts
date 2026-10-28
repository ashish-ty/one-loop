import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIONS, can, ROLES } from "@one-loop/domain";
import { checkAccess } from "../src/auth/access.js";
import type { AppDeps } from "../src/context.js";
import { DomainEvents } from "../src/events.js";
import { buildServer } from "../src/server.js";

describe("checkAccess", () => {
  it("lets anyone through public routes", () => {
    expect(checkAccess("public", null)).toBe("ok");
  });

  it("needs a session for member routes", () => {
    expect(checkAccess("member", null)).toBe("unauthenticated");
    expect(checkAccess("member", { id: "1", role: "contributor", username: "c" })).toBe("ok");
  });

  it("follows the Role matrix for every action and Role", () => {
    for (const action of ACTIONS) {
      expect(checkAccess(action, null)).toBe("unauthenticated");
      for (const role of ROLES) {
        expect(checkAccess(action, { id: "1", role, username: "u" })).toBe(can(role, action) ? "ok" : "forbidden");
      }
    }
  });
});

describe("routes", () => {
  it("every /api and /auth route declares who may call it", async () => {
    const web = mkdtempSync(join(tmpdir(), "web-"));
    writeFileSync(join(web, "index.html"), "x");
    const deps = { providers: {}, events: new DomainEvents(), gateway: { attach: () => undefined, shutdown: async () => undefined }, config: { appDomain: "a.test", firstAdmin: { host: "github", username: "x" } } } as unknown as AppDeps;
    const app = await buildServer({ webRoot: web, checkDatabase: async () => true, api: deps });
    await app.ready();
    expect(app.apiRoutes.length).toBeGreaterThan(0);
    const undeclared = app.apiRoutes.filter((r) => !r.access);
    expect(undeclared).toEqual([]);
    await app.close();
  });
});
