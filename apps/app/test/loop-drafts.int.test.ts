import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStarterLoops } from "../src/loops/starters.js";
import { as } from "./harness.js";
import { startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  await w.h.pool.query("update instance_settings set grilling_harness = 'fake', grilling_cpus = 8, grilling_memory_mb = 16384");
  await seedStarterLoops(w.h.deps.db);
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

type Msg = { role: string; kind: string; text: string; data: Record<string, unknown> | null };
type View = { conversation: { stage: string; status: string; pinnedLoopId: string | null }; messages: Msg[]; briefs: Array<{ state: string; loop: { id: string; name: string; version: number } }> };
const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const view = async (id: string) => (await w.h.app.inject({ method: "GET", url: `/api/conversations/${id}`, ...as(w.owner) })).json() as View;
const post = (url: string, payload: Record<string, unknown> = {}) => w.h.app.inject({ method: "POST", url, ...as(w.owner), payload });
const create = async (body: Record<string, unknown>) => (await post("/api/conversations", body)).json().conversation.id as string;

async function settle(id: string, before: number): Promise<View> {
  let v = await view(id);
  for (let i = 0; i < 400 && (v.conversation.status !== "idle" || v.messages.length < before + 2); i++) {
    await new Promise((r) => setTimeout(r, 250));
    v = await view(id);
  }
  return v;
}

const DRAFT = `oneLoop: 1
name: Drafted cleanup
steps:
  - id: clean
    prompt: Clean up.
    output:
      summary: string
    proof:
      - schema: true
`;
const BROKEN = `oneLoop: 1
name: Drafted broken
steps:
  - id: clean
    prompt: Clean up.
`;
const loopDraft = (yaml: string) => ({ submit: { kind: "loop_draft", text: "Here's a draft.", data: JSON.stringify({ yaml }) } });

describe("Loop drafts from Grilling", () => {
  it("are checked with the same validation as saving", async () => {
    const id = await create({ kind: "loop_builder", title: "Builder" });
    await post(`/api/conversations/${id}/messages`, { text: `Make a cleanup Loop.\n${script([loopDraft(DRAFT)])}`, draft: { name: "Empty", steps: [] } });
    let v = await settle(id, 0);
    expect(v.messages.at(-1)).toMatchObject({ kind: "loop_draft", data: { errors: [], definition: { name: "Drafted cleanup" } } });
    await post(`/api/conversations/${id}/messages`, { text: `Break it.\n${script([loopDraft(BROKEN)])}` });
    v = await settle(id, 2);
    expect((v.messages.at(-1)!.data as { errors: string[] }).errors.join(" ")).toMatch(/has no Proof/);
  });

  it("refuse to change a Starter Loop: copy it first", async () => {
    const develop = (await w.h.pool.query("select id from loops where name = 'Develop' and home = 'starter'")).rows[0].id;
    const id = await create({ kind: "loop_builder", pinnedLoopId: develop });
    const res = await post(`/api/conversations/${id}/messages`, { text: "Add a deploy step" });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/Copy it to edit/);
  });

  it("in the wizard, save as Personal and pin the Brief to the saved version", async () => {
    const id = await create({ workspaceId: w.wsId });
    await post(`/api/conversations/${id}/messages`, { text: `Clean the attic.\n${script([{ submit: { kind: "question", text: "No Loop fits.", data: JSON.stringify({ noFit: true }) } }])}` });
    await settle(id, 0);
    expect((await post(`/api/conversations/${id}/draft-loop`, { text: script([loopDraft(DRAFT)]) })).statusCode).toBe(202);
    let v = await settle(id, 2);
    expect(v.conversation.stage).toBe("new_loop");
    expect(v.messages.at(-1)).toMatchObject({ kind: "loop_draft" });
    const saved = await post(`/api/conversations/${id}/save-loop`, { home: "personal" });
    expect(saved.statusCode, saved.body).toBe(201);
    v = await view(id);
    expect(v.conversation).toMatchObject({ pinnedLoopId: saved.json().loopId, stage: "questions" });
    expect(v.briefs).toEqual([expect.objectContaining({ state: "pending", loop: expect.objectContaining({ id: saved.json().loopId, name: "Drafted cleanup", version: 1 }) })]);
    expect((await post(`/api/conversations/${id}/save-loop`, { home: "catalog" })).statusCode).toBe(403);
  });
});
