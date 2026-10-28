import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let builder: Session;
let alice: Session;
let bob: Session;
let admin: Session;

const loop = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  inputs: [
    { name: "request", type: "string", required: true },
    { name: "repo", type: "repo", required: true },
  ],
  steps: [{ id: "do-it", prompt: "Do the request", output: { summary: "string" }, proof: [{ schema: true }], gated: [{ action: "push", ask: true }] }],
  ...over,
});

beforeAll(async () => {
  h = await startHarness();
  admin = await h.login("github", "first-admin");
  builder = await h.member("loop-builder", "builder");
  alice = await h.member("alice", "contributor");
  bob = await h.member("bob", "contributor");
});
afterAll(async () => {
  await h.stop();
});

describe("Loops and versions", () => {
  let catalogId: string;

  it("lets a Builder publish a Catalog Loop as version 1", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(builder), payload: { home: "catalog", definition: loop("Fix bug") } });
    expect(res.statusCode).toBe(201);
    catalogId = res.json().id;
    expect(res.json().version).toBe(1);
  });

  it("makes a new, never-edited version on every save, recording who saved it", async () => {
    const v2 = await h.app.inject({ method: "POST", url: `/api/loops/${catalogId}/versions`, ...as(builder), payload: { definition: loop("Fix bug", { description: "v2" }) } });
    expect(v2.json().version).toBe(2);
    const page = (await h.app.inject({ method: "GET", url: `/api/loops/${catalogId}`, ...as(alice) })).json();
    expect(page.versions.map((v: { version: number; savedByUsername: string }) => [v.version, v.savedByUsername])).toEqual([[2, "loop-builder"], [1, "loop-builder"]]);
    const v1 = (await h.app.inject({ method: "GET", url: `/api/loops/${catalogId}/versions/1`, ...as(alice) })).json();
    expect(v1.definition.description).toBe("");
  });

  it("refuses a definition that breaks the save rules, naming each problem", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(builder), payload: { home: "catalog", definition: loop("Broken", { steps: [{ id: "a", prompt: "x" }] }) } });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors).toEqual([expect.stringMatching(/has no Proof/)]);
  });

  it("validates without saving, with warnings for Gated actions that don't ask", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops/validate", ...as(alice), payload: { definition: loop("X", { steps: [{ id: "a", prompt: "x", proof: [{ command: "true" }], gated: [{ action: "push", ask: false }] }] }) } });
    expect(res.json()).toEqual({ errors: [], warnings: [expect.stringMatching(/without asking/)] });
  });

  it("refuses a duplicate Catalog name", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(builder), payload: { home: "catalog", definition: loop("fix BUG") } });
    expect(res.statusCode).toBe(409);
  });

  it("only lets Builders and Admins publish to or edit the Catalog", async () => {
    expect((await h.app.inject({ method: "POST", url: "/api/loops", ...as(alice), payload: { home: "catalog", definition: loop("Mine") } })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "POST", url: `/api/loops/${catalogId}/versions`, ...as(alice), payload: { definition: loop("Fix bug") } })).statusCode).toBe(403);
  });
});

describe("Personal Loops", () => {
  let personalId: string;

  it("are visible to and saved by their owner only", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(alice), payload: { home: "personal", definition: loop("My helper") } });
    expect(res.statusCode).toBe(201);
    personalId = res.json().id;
    const aliceList = (await h.app.inject({ method: "GET", url: "/api/loops", ...as(alice) })).json().loops as Array<{ name: string }>;
    expect(aliceList.map((l) => l.name)).toContain("My helper");
    const bobList = (await h.app.inject({ method: "GET", url: "/api/loops", ...as(bob) })).json().loops as Array<{ name: string }>;
    expect(bobList.map((l) => l.name)).not.toContain("My helper");
    expect((await h.app.inject({ method: "GET", url: `/api/loops/${personalId}`, ...as(bob) })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "POST", url: `/api/loops/${personalId}/versions`, ...as(bob), payload: { definition: loop("My helper") } })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "POST", url: `/api/loops/${personalId}/versions`, ...as(alice), payload: { definition: loop("My helper") } })).json().version).toBe(2);
  });

  it("may share a name with another Member's Personal Loop", async () => {
    expect((await h.app.inject({ method: "POST", url: "/api/loops", ...as(bob), payload: { home: "personal", definition: loop("My helper") } })).statusCode).toBe(201);
  });
});

describe("YAML", () => {
  it("exports one version and imports it back as the same definition", async () => {
    const list = (await h.app.inject({ method: "GET", url: "/api/loops", ...as(builder) })).json().loops as Array<{ id: string; name: string }>;
    const id = list.find((l) => l.name === "Fix bug")!.id;
    const exported = await h.app.inject({ method: "GET", url: `/api/loops/${id}/versions/2/export`, ...as(builder) });
    expect(exported.headers["content-type"]).toContain("yaml");
    expect(exported.body).toMatch(/^oneLoop: 1\nname: Fix bug/);
    const renamed = exported.body.replace("name: Fix bug", "name: Fix bug copy");
    const imported = await h.app.inject({ method: "POST", url: "/api/loops/import", ...as(builder), payload: { yaml: renamed } });
    expect(imported.statusCode).toBe(201);
    const back = (await h.app.inject({ method: "GET", url: `/api/loops/${imported.json().id}/versions/1`, ...as(builder) })).json().definition;
    const orig = (await h.app.inject({ method: "GET", url: `/api/loops/${id}/versions/2`, ...as(builder) })).json().definition;
    expect({ ...back, name: "Fix bug" }).toEqual(orig);
  });

  it("imports a same-named Catalog Loop as its next version", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops/import", ...as(builder), payload: { yaml: "oneLoop: 1\nname: Fix bug\nsteps:\n  - id: a\n    prompt: x\n    proof:\n      - command: make test\n" } });
    expect(res.json()).toMatchObject({ created: false, version: 3 });
  });

  it("validates an import with the save rules", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops/import", ...as(builder), payload: { yaml: "oneLoop: 1\nname: Bad\nsteps: []\n" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors[0]).toMatch(/at least one step/);
  });

  it("is for Builders and Admins only", async () => {
    expect((await h.app.inject({ method: "POST", url: "/api/loops/import", ...as(alice), payload: { yaml: "x" } })).statusCode).toBe(403);
  });

  it("checks hand-offs against the Catalog", async () => {
    const handOff = loop("Triage-ish", { steps: [{ id: "a", prompt: "x", output: { v: "string" }, proof: [{ schema: true }], gated: [{ action: "hand_off", loop: "Fix bug copy", mapping: { request: "outputs.a.v", repo: "outputs.a.v" }, ask: true }] }] });
    const res = await h.app.inject({ method: "POST", url: "/api/loops/validate", ...as(builder), payload: { definition: handOff } });
    expect(res.json().errors).toEqual([]);
    const missing = loop("Triage-ish", { steps: [{ id: "a", prompt: "x", output: { v: "string" }, proof: [{ schema: true }], gated: [{ action: "hand_off", loop: "Fix bug copy", mapping: {}, ask: true }] }] });
    expect((await h.app.inject({ method: "POST", url: "/api/loops/validate", ...as(builder), payload: { definition: missing } })).json().errors).toEqual([expect.stringMatching(/required input "request"/), expect.stringMatching(/required input "repo"/)]);
  });
});

describe("Starter Loops", () => {
  it("are read-only, and only Admins hide them", async () => {
    const { rows } = await h.pool.query("insert into loops (name, home, latest_version) values ('Do a task', 'starter', 1) returning id");
    const id = rows[0].id as string;
    await h.pool.query("insert into loop_versions (loop_id, version, definition) values ($1, 1, $2)", [id, JSON.stringify(loop("Do a task"))]);
    expect((await h.app.inject({ method: "POST", url: `/api/loops/${id}/versions`, ...as(builder), payload: { definition: loop("Do a task") } })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "PATCH", url: `/api/loops/${id}/hidden`, ...as(builder), payload: { hidden: true } })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "PATCH", url: `/api/loops/${id}/hidden`, ...as(admin), payload: { hidden: true } })).statusCode).toBe(200);
    const contribList = (await h.app.inject({ method: "GET", url: "/api/loops", ...as(alice) })).json().loops as Array<{ name: string }>;
    expect(contribList.map((l) => l.name)).not.toContain("Do a task");
    const adminList = (await h.app.inject({ method: "GET", url: "/api/loops", ...as(admin) })).json().loops as Array<{ name: string; home: string }>;
    expect(adminList[0]).toMatchObject({ name: "Do a task", home: "starter" });
  });
});

describe("Loop builder rules", () => {
  const save = (who: Session, home: "personal" | "catalog", def: Record<string, unknown>) => h.app.inject({ method: "POST", url: "/api/loops", ...as(who), payload: { home, definition: def } });

  it("leaves the Grilling setting to Builders and Admins", async () => {
    expect((await save(alice, "personal", loop("Alice asks", { grilling: "required" }))).statusCode).toBe(403);
    const mine = await save(alice, "personal", loop("Alice plain"));
    expect(mine.statusCode).toBe(201);
    const change = await h.app.inject({ method: "POST", url: `/api/loops/${mine.json().id}/versions`, ...as(alice), payload: { definition: loop("Alice plain", { grilling: "off" }) } });
    expect(change.statusCode).toBe(403);
    const same = await h.app.inject({ method: "POST", url: `/api/loops/${mine.json().id}/versions`, ...as(alice), payload: { definition: loop("Alice plain", { description: "v2" }) } });
    expect(same.statusCode).toBe(200);
    expect((await save(builder, "catalog", loop("Builder asks", { grilling: "required" }))).statusCode).toBe(201);
  });

  it("copies a Loop into a draft noted with where it came from", async () => {
    const src = await save(builder, "catalog", loop("Copy source"));
    const copy = await h.app.inject({ method: "POST", url: `/api/loops/${src.json().id}/copy`, ...as(alice), payload: { home: "personal" } });
    expect(copy.statusCode).toBe(201);
    const page = (await h.app.inject({ method: "GET", url: `/api/loops/${copy.json().id}`, ...as(alice) })).json();
    expect(page.copiedFrom).toMatchObject({ name: "Copy source", version: 1 });
    expect(page.versions[0]).toMatchObject({ note: "Copied from Copy source v1", savedByUsername: "alice", runsPinned: 0 });
    expect((await h.app.inject({ method: "POST", url: `/api/loops/${src.json().id}/copy`, ...as(alice), payload: { home: "catalog" } })).statusCode).toBe(403);
  });
});

