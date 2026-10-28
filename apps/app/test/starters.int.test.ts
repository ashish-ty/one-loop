import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStarterLoops } from "../src/loops/starters.js";
import { as } from "./harness.js";
import { startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let starters: Map<string, string>;

beforeAll(async () => {
  // A Workspace with no Check command: Develop and Triage must refuse it.
  w = await startRunWorld({ checkCommand: null });
  await seedStarterLoops(w.h.deps.db);
  const rows = (await w.h.pool.query("select id, name from loops where home = 'starter'")).rows as Array<{ id: string; name: string }>;
  starters = new Map(rows.map((r) => [r.name, r.id]));
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

const raise = (loopId: string, inputs: Record<string, unknown> = {}) => w.h.app.inject({ method: "POST", url: "/api/runs", ...as(w.owner), payload: { loopId, workspaceId: w.wsId, requestText: "Try it", inputs } });

describe("Starter Loops", () => {
  it("seed once, and add a version on upgrade without touching pinned Runs", async () => {
    expect([...starters.keys()].sort()).toEqual(["Develop", "Do a task", "Research", "Triage"]);
    expect(await seedStarterLoops(w.h.deps.db)).toEqual({ created: [], upgraded: [] });
    const doTask = starters.get("Do a task")!;
    const res = await raise(doTask);
    expect(res.statusCode, res.body).toBe(201);
    // As if this Instance had an older one-loop's version.
    await w.h.pool.query("update loop_versions set definition = jsonb_set(definition, '{description}', '\"older\"') where loop_id = $1 and version = 1", [doTask]);
    expect(await seedStarterLoops(w.h.deps.db)).toEqual({ created: [], upgraded: ["Do a task"] });
    const versions = (await w.h.pool.query("select version from loop_versions where loop_id = $1 order by version", [doTask])).rows.map((r) => r.version);
    expect(versions).toEqual([1, 2]);
    expect((await w.h.pool.query("select loop_version from runs where id = $1", [res.json().id])).rows[0].loop_version).toBe(1);
  });

  it("can't be edited, only copied", async () => {
    const id = starters.get("Research")!;
    const loop = (await w.h.app.inject({ method: "GET", url: `/api/loops/${id}`, ...as(w.builder) })).json();
    const save = await w.h.app.inject({ method: "POST", url: `/api/loops/${id}/versions`, ...as(w.admin), payload: { definition: loop.definition ?? loop.latest?.definition } });
    expect(save.statusCode).toBe(403);
    const copy = await w.h.app.inject({ method: "POST", url: `/api/loops/${id}/copy`, ...as(w.builder), payload: { home: "catalog" } });
    expect(copy.statusCode, copy.body).toBe(201);
    expect(copy.json().name).toBe("Research (copy)");
    const row = (await w.h.pool.query("select home, copied_from_version_id from loops where id = $1", [copy.json().id])).rows[0];
    expect(row.home).toBe("catalog");
    expect(row.copied_from_version_id).not.toBeNull();
  });

  it("Develop and Triage refuse before any spend on a Workspace with no Check command", async () => {
    for (const name of ["Develop", "Triage"]) {
      const res = await raise(starters.get(name)!, { issue: "https://example.com/x/issues/1" });
      expect(res.statusCode, `${name}: ${res.body}`).toBe(400);
      expect(res.json().error).toBe("needs_check_command");
    }
    expect((await w.h.pool.query("select count(*)::int as n from runs where loop_id = any($1)", [[starters.get("Develop"), starters.get("Triage")]])).rows[0].n).toBe(0);
    expect((await raise(starters.get("Research")!)).statusCode).toBe(201);
  });

  it("Research runs to Done with the fake agent on the Instance's default Harness", async () => {
    await w.h.pool.query("update instance_settings set default_harness = 'fake'");
    const res = await raise(starters.get("Research")!, { web_access: "no" });
    const run = await w.waitFor(res.json().id, ["done", "failed", "paused"]);
    expect(run.run.state, JSON.stringify({ item: run.openItem, passes: run.passes })).toBe("done");
  });

  it("can be hidden from the Catalog by an Admin", async () => {
    const id = starters.get("Triage")!;
    expect((await w.h.app.inject({ method: "PATCH", url: `/api/loops/${id}/hidden`, ...as(w.admin), payload: { hidden: true } })).statusCode).toBe(200);
    const names = (await w.h.app.inject({ method: "GET", url: "/api/loops", ...as(w.owner) })).json().loops.map((l: { name: string }) => l.name);
    expect(names).not.toContain("Triage");
    expect(names).toContain("Develop");
  });
});
