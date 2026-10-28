import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStarterLoops } from "../src/loops/starters.js";
import { as } from "./harness.js";
import { startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let noteLoop: string;
let offLoop: string;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  await w.h.pool.query("update instance_settings set grilling_harness = 'fake', grilling_cpus = 8, grilling_memory_mb = 16384");
  await seedStarterLoops(w.h.deps.db);
  noteLoop = await w.createLoop("Write a note", { inputs: [{ name: "request", type: "string", required: true }, { name: "tone", type: "string", required: true }], steps: [{ id: "write", prompt: "Write it.", proof: [{ command: "true" }] }] });
  offLoop = await w.createLoop("No questions", { grilling: "off", steps: [{ id: "go", prompt: "Go.", proof: [{ command: "true" }] }] });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

type Brief = { id: string; state: string; requestText: string; loop: { id: string; name: string }; run: { id: string } | null };
type View = { conversation: { stage: string; status: string; cap: string; containerId: string | null }; messages: Array<{ role: string; kind: string; data: Record<string, unknown> | null }>; briefs: Brief[] };

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const create = async (body: Record<string, unknown>) => (await w.h.app.inject({ method: "POST", url: "/api/conversations", ...as(w.owner), payload: body })).json().conversation.id as string;
const view = async (id: string) => (await w.h.app.inject({ method: "GET", url: `/api/conversations/${id}`, ...as(w.owner) })).json() as View;
const post = (url: string, payload?: Record<string, unknown>) => w.h.app.inject({ method: "POST", url, ...as(w.owner), ...(payload ? { payload } : {}) });

async function say(id: string, actions: unknown[], text = "Please"): Promise<View> {
  const before = (await view(id)).messages.length;
  expect((await post(`/api/conversations/${id}/messages`, { text: `${text}\n${script(actions)}` })).statusCode).toBe(202);
  let v = await view(id);
  for (let i = 0; i < 400 && (v.conversation.status !== "idle" || v.messages.length < before + 2); i++) {
    await new Promise((r) => setTimeout(r, 250));
    v = await view(id);
  }
  return v;
}
const briefUpdate = (loop: string, requestText: string) => ({ submit: { kind: "brief_update", text: "Brief", data: JSON.stringify({ loop, requestText, inputs: { tone: "warm" } }) } });

describe("Raise wizard", () => {
  it("pinning a Loop with Grilling off starts no session and goes straight to Review", async () => {
    const id = await create({ pinnedLoopId: offLoop, workspaceId: w.wsId });
    const v = await view(id);
    expect(v.conversation).toMatchObject({ stage: "review", containerId: null });
    expect(v.messages).toEqual([]);
    expect(v.briefs).toEqual([expect.objectContaining({ state: "pending", loop: expect.objectContaining({ id: offLoop }) })]);
    expect(await w.h.deps.launcher.list({ kind: "grilling", id })).toEqual([]);
  });

  it("Let Grilling choose takes the Loop Grilling names; a pinned Loop is never swapped", async () => {
    const free = await create({ workspaceId: w.wsId });
    expect((await say(free, [briefUpdate("Write a note", "A note")])).briefs.map((b) => b.loop.name)).toEqual(["Write a note"]);
    const pinned = await create({ pinnedLoopId: offLoop === noteLoop ? noteLoop : noteLoop, workspaceId: w.wsId });
    expect((await say(pinned, [briefUpdate("No questions", "Swap me")])).briefs.map((b) => b.loop.name)).toEqual(["Write a note"]);
  });

  it("Approve & raise needs the required inputs, raises from the Brief, and finishes the Conversation", async () => {
    const id = await create({ pinnedLoopId: noteLoop, workspaceId: w.wsId });
    expect((await post(`/api/conversations/${id}/review`)).statusCode).toBe(204);
    const [brief] = (await view(id)).briefs;
    expect((await post(`/api/briefs/${brief!.id}/raise`)).statusCode).toBe(400);
    await w.h.app.inject({ method: "PATCH", url: `/api/briefs/${brief!.id}`, ...as(w.owner), payload: { requestText: "Write a short note", inputs: { tone: "dry" } } });
    const res = await post(`/api/briefs/${brief!.id}/raise`);
    expect(res.statusCode, res.body).toBe(201);
    const v = await view(id);
    expect(v.conversation.stage).toBe("done");
    expect(v.briefs[0]).toMatchObject({ state: "raised", run: { id: res.json().runId } });
    const [run] = (await w.h.pool.query("select conversation_id, brief_id, inputs from runs where id = $1", [res.json().runId])).rows;
    expect(run).toMatchObject({ conversation_id: id, brief_id: brief!.id, inputs: { tone: "dry", request: "Write a short note" } });
  });

  it("refuses to raise, with the reason, when the Workspace has no good Snapshot", async () => {
    const repoId = (await w.h.pool.query("select id from repositories limit 1")).rows[0].id;
    const ws = await w.h.app.inject({ method: "POST", url: "/api/workspaces", ...as(w.builder), payload: { name: "never-built", repositories: [{ repositoryId: repoId, dir: "app" }], setupSteps: ["exit 1"], cpus: 1, memoryMb: 512, diskGb: 5, checkCommand: "true" } });
    expect(ws.statusCode, ws.body).toBe(201);
    const wsId = ws.json().id as string;
    const id = await create({ pinnedLoopId: offLoop, workspaceId: wsId });
    const [brief] = (await view(id)).briefs;
    await w.h.app.inject({ method: "PATCH", url: `/api/briefs/${brief!.id}`, ...as(w.owner), payload: { requestText: "Go" } });
    const res = await post(`/api/briefs/${brief!.id}/raise`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: "no_snapshot", message: expect.stringContaining("never-built has no good Snapshot") });
    expect((await w.h.pool.query("select count(*)::int as n from runs where workspace_id = $1", [wsId])).rows[0].n).toBe(0);
  });

  it("lets Approve & raise through after a second cap, once the inputs are filled", async () => {
    await w.h.pool.query("update instance_settings set grilling_cost_cap_usd = 0.5");
    try {
      const id = await create({ pinnedLoopId: noteLoop, workspaceId: w.wsId });
      await say(id, [{ usage: { costUsd: 0.6 } }, briefUpdate("Write a note", "Capped note")]);
      await post(`/api/conversations/${id}/keep-going`);
      const ended = await say(id, [{ usage: { costUsd: 1.2 } }, { submit: { kind: "question", text: "More?" } }]);
      expect(ended.conversation.cap).toBe("ended");
      expect((await post(`/api/conversations/${id}/review`)).statusCode).toBe(204);
      const [brief] = (await view(id)).briefs;
      expect((await post(`/api/briefs/${brief!.id}/raise`)).statusCode).toBe(201);
    } finally {
      await w.h.pool.query("update instance_settings set grilling_cost_cap_usd = 3");
    }
  });

  it("offers Do a task when no Loop fits", async () => {
    const id = await create({ workspaceId: w.wsId });
    const v = await say(id, [{ submit: { kind: "question", text: "No Loop fits this.", data: JSON.stringify({ noFit: true }) } }], "Rename the wiki");
    expect(v.messages.at(-1)).toMatchObject({ kind: "question", data: { noFit: true } });
    expect((await post(`/api/conversations/${id}/use-do-a-task`)).statusCode).toBe(204);
    const after = await view(id);
    expect(after.conversation.stage).toBe("review");
    expect(after.briefs[0]).toMatchObject({ loop: { name: "Do a task" }, requestText: expect.stringContaining("Rename the wiki") });
  });
});
