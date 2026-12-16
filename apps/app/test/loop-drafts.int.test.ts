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
type Msg2 = Msg & { id: string };
type Card = { state: string; actions: Array<{ id: string; label: string; href?: string }>; outcome: { loopId: string; loopName: string; version: number } | null; errors: string[] };
type View = { conversation: { stage: string; status: string; pinnedLoopId: string | null }; messages: Msg2[]; briefs: Array<{ state: string; loop: { id: string; name: string; version: number } }>; cards: Record<string, Card> };
const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const view = async (id: string, who = w.owner) => (await w.h.app.inject({ method: "GET", url: `/api/conversations/${id}`, ...as(who) })).json() as View;
const post = (url: string, payload: Record<string, unknown> = {}, who = w.owner) => w.h.app.inject({ method: "POST", url, ...as(who), payload });
const act = (id: string, messageId: string, action: string, who = w.owner) => post(`/api/conversations/${id}/messages/${messageId}/actions/${action}`, {}, who);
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

const named = (yaml: string, name: string) => yaml.replace(/^name: .*$/m, `name: ${name}`);

describe("Draft actions on a Loop draft", () => {
  it("save the newest valid draft as a personal Loop from the Conversation page, then update it", async () => {
    const id = await create({ kind: "loop_builder", title: "Builder: New Loop" });
    await post(`/api/conversations/${id}/messages`, { text: `Make a Loop.\n${script([loopDraft(named(DRAFT, "Chat saved"))])}` });
    let v = await settle(id, 0);
    const first = v.messages.at(-1)!;
    expect(v.cards[first.id]).toMatchObject({ state: "live" });
    expect(v.cards[first.id]!.actions.map((a) => a.id)).toEqual(["save_personal", "open_in_builder"]);
    expect(v.cards[first.id]!.actions[1]!.href).toBe(`/loops/new?conversation=${id}`);

    const saved = await act(id, first.id, "save_personal");
    expect(saved.statusCode, saved.body).toBe(201);
    const loopId = saved.json().outcome.loopId as string;
    v = await view(id);
    expect(v.cards[first.id]).toMatchObject({ state: "done", actions: [], outcome: { loopId, loopName: "Chat saved", version: 1 } });
    expect(v.messages.at(-1)).toMatchObject({ role: "system", kind: "draft_action", text: "Saved Loop Chat saved v1 as a personal Loop." });
    // A Loop builder Conversation never pins the Loop, so it gets no Brief.
    expect(v.conversation.pinnedLoopId).toBeNull();
    expect(v.briefs).toEqual([]);
    const loops = (await w.h.app.inject({ method: "GET", url: "/api/loops", ...as(w.owner) })).json().loops as Array<{ id: string; home: string }>;
    expect(loops).toContainEqual(expect.objectContaining({ id: loopId, home: "personal" }));
    expect((await act(id, first.id, "save_personal")).statusCode).toBe(409);

    // Grilling hears what was saved with the Member's next words, and drafts again.
    const n = v.messages.length;
    await post(`/api/conversations/${id}/messages`, { text: `Add a step.\n${script([loopDraft(named(DRAFT, "Chat saved"))])}` });
    v = await settle(id, n);
    const second = v.messages.at(-1)!;
    expect(v.cards[second.id]!.actions.map((a) => [a.id, a.label])).toEqual([
      ["update_saved", "Update Chat saved"],
      ["save_personal", "Save as new personal Loop"],
      ["open_in_builder", "Open in builder"],
    ]);
    const updated = await act(id, second.id, "update_saved");
    expect(updated.statusCode, updated.body).toBe(201);
    expect(updated.json().outcome).toMatchObject({ loopId, version: 2 });
    expect((await view(id)).messages.at(-1)!.text).toBe("Updated Loop Chat saved to v2.");
  });

  it("refuse a superseded or invalid draft, an action the draft doesn't offer, and another Member", async () => {
    const id = await create({ kind: "loop_builder", title: "Builder" });
    await post(`/api/conversations/${id}/messages`, { text: `One.\n${script([loopDraft(named(DRAFT, "Refusals one"))])}` });
    let v = await settle(id, 0);
    const old = v.messages.at(-1)!;
    await post(`/api/conversations/${id}/messages`, { text: `Two.\n${script([loopDraft(BROKEN)])}` });
    v = await settle(id, 2);
    const bad = v.messages.at(-1)!;
    expect(v.cards[old.id]!.state).toBe("live");
    expect(v.cards[bad.id]).toMatchObject({ state: "invalid", actions: [expect.objectContaining({ id: "ask_to_fix" })] });
    expect((await act(id, bad.id, "save_personal")).json()).toMatchObject({ error: "draft_invalid" });
    expect((await act(id, old.id, "publish_catalog")).statusCode).toBe(400);
    expect((await act(id, old.id, "open_in_builder")).statusCode).toBe(400);
    expect((await act(id, old.id, "save_personal", w.builder)).statusCode).toBe(404);

    await post(`/api/conversations/${id}/messages`, { text: `Three.\n${script([loopDraft(named(DRAFT, "Refusals three"))])}` });
    v = await settle(id, 4);
    expect(v.cards[old.id]!.state).toBe("superseded");
    expect((await act(id, old.id, "save_personal")).json()).toMatchObject({ error: "draft_superseded" });
  });

  it("let Builders publish a draft to the Catalog", async () => {
    const id = (await post("/api/conversations", { kind: "loop_builder", title: "Builder" }, w.builder)).json().conversation.id as string;
    await post(`/api/conversations/${id}/messages`, { text: `Go.\n${script([loopDraft(named(DRAFT, "Published from chat"))])}` }, w.builder);
    let v = await view(id, w.builder);
    for (let i = 0; i < 400 && (v.conversation.status !== "idle" || v.messages.length < 2); i++) {
      await new Promise((r) => setTimeout(r, 250));
      v = await view(id, w.builder);
    }
    const d = v.messages.at(-1)!;
    expect(v.cards[d.id]!.actions.map((a) => a.id)).toEqual(["save_personal", "publish_catalog", "open_in_builder"]);
    const res = await act(id, d.id, "publish_catalog", w.builder);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().outcome).toMatchObject({ home: "catalog", loopName: "Published from chat" });
  });

  it("in the Raise wizard, pin the Brief to the Loop saved with a Draft action", async () => {
    const id = await create({ workspaceId: w.wsId });
    await post(`/api/conversations/${id}/messages`, { text: `Tidy the shed.\n${script([{ submit: { kind: "question", text: "No Loop fits.", data: JSON.stringify({ noFit: true }) } }])}` });
    await settle(id, 0);
    await post(`/api/conversations/${id}/draft-loop`, { text: script([loopDraft(named(DRAFT, "Wizard saved"))]) });
    let v = await settle(id, 2);
    const d = v.messages.at(-1)!;
    const res = await act(id, d.id, "save_personal");
    expect(res.statusCode, res.body).toBe(201);
    v = await view(id);
    expect(v.conversation).toMatchObject({ pinnedLoopId: res.json().outcome.loopId, stage: "questions" });
    expect(v.briefs).toEqual([expect.objectContaining({ state: "pending", loop: expect.objectContaining({ name: "Wizard saved", version: 1 }) })]);
  });
});

describe("A Grilling turn without submit_output", () => {
  // The runner nudges once inside the turn; past that, the app asks again once in a new turn.
  it("is asked again once, and the resent draft is kept", async () => {
    const id = await create({ kind: "loop_builder", title: "Builder" });
    await post(`/api/conversations/${id}/messages`, { text: `Draft it.\n${script([{ setNext: [{ say: "Prose again." }, { setNext: [loopDraft(named(DRAFT, "Resent draft"))] }] }, { say: "submit_output: kind loop_draft, yaml oneLoop: 1 ..." }])}` });
    const v = await settle(id, 0);
    expect(v.messages.map((m) => [m.role, m.kind])).toEqual([["member", "text"], ["grilling", "loop_draft"]]);
  });

  it("shows its text and a note saying nothing was kept when the resend fails too", async () => {
    const id = await create({ kind: "loop_builder", title: "Builder" });
    await post(`/api/conversations/${id}/messages`, { text: `Draft it.\n${script([{ setNext: [{ say: "Still prose." }, { setNext: [{ say: "Prose again." }, { setNext: [{ say: "And again." }] }] }] }, { say: "Here is the YAML as prose." }])}` });
    const v = await settle(id, 0);
    expect(v.messages.map((m) => [m.role, m.kind, m.text])).toEqual([
      ["member", "text", expect.any(String)],
      ["grilling", "text", expect.stringContaining("Here is the YAML as prose.")],
      ["system", "error", expect.stringMatching(/without its structured reply/)],
    ]);
  });
});
