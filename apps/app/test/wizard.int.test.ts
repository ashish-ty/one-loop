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

type Brief = { id: string; state: string; requestText: string; workspaceId: string | null; loop: { id: string; name: string }; run: { id: string } | null };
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

  it("stacks several Briefs, each raising its own Run linked to the Conversation", async () => {
    const id = await create({ workspaceId: w.wsId });
    const split = (index: number, text: string) => ({ submit: { kind: "brief_update", text: "Brief", data: JSON.stringify({ loop: "Write a note", requestText: text, inputs: { tone: "warm" }, index }) } });
    await say(id, [split(0, "First note")]);
    const v = await say(id, [split(1, "Second note")]);
    expect(v.briefs.map((b) => b.requestText)).toEqual(["First note", "Second note"]);
    expect((await post(`/api/conversations/${id}/review`)).statusCode).toBe(204);
    const res = await post(`/api/conversations/${id}/raise-all`);
    const results = res.json().results as Array<{ runId?: string; error?: string }>;
    expect(results.map((r) => Boolean(r.runId))).toEqual([true, true]);
    const runs = (await w.h.pool.query("select conversation_id from runs where id = any($1)", [results.map((r) => r.runId)])).rows;
    expect(runs).toEqual([{ conversation_id: id }, { conversation_id: id }]);
    expect((await view(id)).conversation.stage).toBe("done");
  });

  it("discards a Brief, and changing its Loop keeps text and decisions, maps inputs, and a required Loop goes back to Questions", async () => {
    const required = await w.createLoop("Ask first", { grilling: "required", inputs: [{ name: "request", type: "string", required: true }, { name: "tone", type: "string" }, { name: "audience", type: "string", required: true }], steps: [{ id: "a", prompt: "A.", proof: [{ command: "true" }] }] });
    const id = await create({ workspaceId: w.wsId });
    await say(id, [{ submit: { kind: "brief_update", text: "B", data: JSON.stringify({ loop: "Write a note", requestText: "Keep me", inputs: { tone: "warm", extra: "x" }, decisions: ["Short"], index: 0 }) } }]);
    await say(id, [{ submit: { kind: "brief_update", text: "B", data: JSON.stringify({ loop: "Write a note", requestText: "Drop me", inputs: { tone: "cold" }, index: 1 }) } }]);
    await post(`/api/conversations/${id}/review`);
    const [keep, drop] = (await view(id)).briefs;
    expect((await post(`/api/briefs/${drop!.id}/discard`)).statusCode).toBe(204);
    const changed = await post(`/api/briefs/${keep!.id}/loop`, { loopId: required });
    expect(changed.json()).toEqual({ backToQuestions: true });
    const v = await view(id);
    expect(v.conversation.stage).toBe("questions");
    expect(v.briefs.map((b) => b.state)).toEqual(["pending", "discarded"]);
    expect(v.briefs[0]).toMatchObject({ requestText: "Keep me", decisions: ["Short"], inputs: { request: "Keep me", tone: "warm" }, sharpness: "needs answers", loop: { name: "Ask first" } });
    expect((v.briefs[0] as unknown as { inputs: Record<string, unknown> }).inputs.extra).toBeUndefined();
  });

  it("keeps pending Briefs when the Member leaves, and reopening resumes the stage and session", async () => {
    const id = await create({ workspaceId: w.wsId });
    const first = await say(id, [briefUpdate("Write a note", "Come back to me")]);
    await post(`/api/conversations/${id}/review`);
    expect(await w.h.deps.grilling.stopIdle(new Date(Date.now() + 20 * 60_000))).toBeGreaterThanOrEqual(1);
    const back = await view(id);
    expect(back.conversation).toMatchObject({ stage: "review", containerId: null });
    expect(back.briefs.map((b) => b.state)).toEqual(["pending"]);
    const drafts = (await w.h.app.inject({ method: "GET", url: "/api/conversations?drafts=true", ...as(w.owner) })).json().conversations as Array<{ id: string }>;
    expect(drafts.map((c) => c.id)).toContain(id);
    const resumed = await say(id, [{ submit: { kind: "question", text: "Anything else?" } }]);
    expect((resumed as unknown as { conversation: { sessionId: string } }).conversation.sessionId).toBe((first as unknown as { conversation: { sessionId: string } }).conversation.sessionId);
  });

  it("choosing the Workspace in Questions gives Grilling its repos, and fills pending Briefs that had none", async () => {
    const id = await create({ pinnedLoopId: noteLoop });
    let v = await say(id, [briefUpdate("Write a note", "A note")]);
    expect(v.briefs[0]).toMatchObject({ workspaceId: null });
    const res = await w.h.app.inject({ method: "PATCH", url: `/api/conversations/${id}`, ...as(w.owner), payload: { workspaceId: w.wsId } });
    expect(res.statusCode, res.body).toBe(204);
    v = await say(id, [{ run: "test -f /workspace/app/README.md && echo HAS_REPO" }, { submit: { kind: "question", text: "Seen it" } }]);
    expect(v.briefs[0]).toMatchObject({ workspaceId: w.wsId });
    const [c] = await w.h.deps.launcher.list({ kind: "grilling", id });
    expect((await w.h.deps.launcher.exec({ id: c!.id, cmd: ["test", "-f", "/workspace/app/README.md"] })).exitCode).toBe(0);
  });

  it("choosing a Workspace on a Brief card gives the Conversation that Workspace when it had none", async () => {
    const id = await create({ pinnedLoopId: noteLoop });
    const v = await say(id, [briefUpdate("Write a note", "A note")]);
    const res = await w.h.app.inject({ method: "PATCH", url: `/api/briefs/${v.briefs[0]!.id}`, ...as(w.owner), payload: { workspaceId: w.wsId } });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const after = (await w.h.pool.query("select workspace_id from conversations where id = $1", [id])).rows[0];
    expect(after.workspace_id).toBe(w.wsId);
  });

  it("leaves finished Conversations out of Drafts", async () => {
    const id = await create({ pinnedLoopId: offLoop, workspaceId: w.wsId });
    const [brief] = (await view(id)).briefs;
    await w.h.app.inject({ method: "PATCH", url: `/api/briefs/${brief!.id}`, ...as(w.owner), payload: { requestText: "Done soon" } });
    await post(`/api/briefs/${brief!.id}/raise`);
    const drafts = (await w.h.app.inject({ method: "GET", url: "/api/conversations?drafts=true", ...as(w.owner) })).json().conversations as Array<{ id: string }>;
    expect(drafts.map((c) => c.id)).not.toContain(id);
  });
});
