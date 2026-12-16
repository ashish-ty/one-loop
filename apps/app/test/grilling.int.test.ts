import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true", runSecrets: { WORLD_TOKEN: "world-run-secret-1" } });
  await w.h.pool.query("update instance_settings set grilling_harness = 'fake', grilling_cpus = 8, grilling_memory_mb = 16384");
  await w.createLoop("Write a note", { steps: [{ id: "write", prompt: "Write it.", proof: [{ command: "true" }] }] });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

type Msg = { role: string; kind: string; text: string; data: Record<string, unknown> | null };
type View = { conversation: { status: string; cap: string; extensionUsed: boolean; sessionId: string | null; containerId: string | null; costUsd: number }; messages: Msg[]; briefs: Array<{ state: string; requestText: string; decisions: string[] }> };

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const reply = (kind: string, text: string, extra: Record<string, unknown> = {}) => ({ submit: { kind, text, ...extra } });

async function create(body: Record<string, unknown> = {}): Promise<string> {
  const res = await w.h.app.inject({ method: "POST", url: "/api/conversations", ...as(w.owner), payload: { workspaceId: w.wsId, ...body } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().conversation.id;
}
const view = async (id: string) => (await w.h.app.inject({ method: "GET", url: `/api/conversations/${id}`, ...as(w.owner) })).json() as View;
const send = (id: string, text: string) => w.h.app.inject({ method: "POST", url: `/api/conversations/${id}/messages`, ...as(w.owner), payload: { text } });

/** Writes, then waits for Grilling's answer (or a system note) and an idle session. */
async function say(id: string, actions: unknown[]): Promise<View> {
  const before = (await view(id)).messages.length;
  const res = await send(id, `Please.\n${script(actions)}`);
  expect(res.statusCode, res.body).toBe(202);
  let v = await view(id);
  for (let i = 0; i < 400 && (v.conversation.status !== "idle" || v.messages.length < before + 2); i++) {
    await new Promise((r) => setTimeout(r, 250));
    v = await view(id);
  }
  return v;
}
const last = (v: View) => v.messages.filter((m) => m.role !== "member").at(-1)!;

describe("Grilling sessions", () => {
  it("run read-only on the Workspace's repos and reply with a question", async () => {
    const id = await create();
    const v = await say(id, [{ run: "cat /workspace/app/README.md >/dev/null; touch /workspace/app/x 2>/dev/null || true" }, reply("question", "Which page?", { suggestions: ["Home", "About"] })]);
    expect(last(v)).toMatchObject({ role: "grilling", kind: "question", text: "Which page?", data: { suggestions: ["Home", "About"] } });
    const [c] = await w.h.deps.launcher.list({ kind: "grilling", id });
    expect(c!.role).toBe("grilling");
    execFileSync("docker", ["exec", c!.id, "test", "-f", "/workspace/app/README.md"]);
    expect(() => execFileSync("docker", ["exec", c!.id, "test", "-e", "/workspace/app/x"], { stdio: "ignore" })).toThrow();
    const env = execFileSync("docker", ["inspect", "-f", "{{json .Config.Env}}", c!.id], { encoding: "utf8" });
    expect(env).not.toMatch(/ghs_|x-access-token|world-run-secret-1/);
  });

  it("reply in each structured kind, and a Brief update fills a pending Brief", async () => {
    const id = await create();
    const kinds: Array<[string, Record<string, unknown>]> = [
      ["brief_update", { loop: "Write a note", requestText: "Write a hello note", decisions: ["In English"] }],
      ["loop_draft", { yaml: "oneLoop: 1\nname: Draft\nsteps: []\n" }],
      ["workspace_draft", { definition: { name: "draft", startSteps: ["npm ci"] } }],
      ["map_proposal", { title: "Billing", destination: "Invoices ship", tickets: [{ question: "Which provider?" }] }],
      ["map_change", { changes: [{ add: "Ticket" }] }],
    ];
    for (const [kind, data] of kinds) {
      const v = await say(id, [reply(kind, `A ${kind}`, { data: JSON.stringify(data) })]);
      expect(last(v)).toMatchObject({ role: "grilling", kind, text: `A ${kind}` });
    }
    // A Map proposal moved the wizard to its Proposed Map stage.
    expect((await w.h.pool.query("select stage from conversations where id = $1", [id])).rows[0].stage).toBe("proposed_map");
    const v = await view(id);
    expect(v.briefs).toEqual([expect.objectContaining({ state: "pending", requestText: "Write a hello note", decisions: ["In English"] })]);
    // Asked once to send it again, Grilling sends it broken a second time: its text shows, with what was wrong.
    const broken = reply("map_proposal", "Broken", { data: "{not json" });
    const bad = await say(id, [{ setNext: [broken] }, broken]);
    expect(bad.messages.slice(-2).map((m) => [m.role, m.kind])).toEqual([
      ["grilling", "text"],
      ["system", "error"],
    ]);
    expect(bad.messages.filter((m) => m.text === "Broken")).toHaveLength(1);
  });

  it("take a batch from submit_output's typed questions field, as an ask-the-user tool's", async () => {
    const id = await create();
    const questions = [
      { header: "Scope", question: "Which tables move first?", options: [{ label: "All at once", description: "One cut-over" }, { label: "Orders first", description: "Smaller risk" }], recommended: 1 },
      { header: "Downtime", question: "How much downtime is fine?", options: [{ label: "None", description: "Dual writes" }, { label: "An hour", description: "Simple dump and load" }] },
    ];
    const v = await say(id, [reply("question", "Two things first.", { questions })]);
    expect(last(v)).toMatchObject({ role: "grilling", kind: "question", text: "Two things first.", data: { questions: [expect.objectContaining({ header: "Scope", recommended: 1 }), expect.objectContaining({ header: "Downtime" })] } });
  });

  it("ask once for a reply again when it comes without its data, and keep the fixed one", async () => {
    const id = await create();
    const fixed = reply("brief_update", "Noted.", { data: JSON.stringify({ loop: "Write a note", requestText: "Move the database to Postgres" }) });
    const v = await say(id, [{ setNext: [fixed] }, { say: "Here's the Brief." }, reply("brief_update", ".")]);
    expect(v.messages.filter((m) => m.role !== "member").map((m) => [m.role, m.kind, m.text])).toEqual([["grilling", "brief_update", "Noted."]]);
    expect(v.briefs).toEqual([expect.objectContaining({ state: "pending", requestText: "Move the database to Postgres" })]);
    expect(v.conversation.status).toBe("idle");
  });

  it("ask a batch of questions that carries the Brief so far, only when grilling a request to raise", async () => {
    const questions = [
      { header: "Tone", question: "Which tone?", options: [{ label: "Warm" }, { label: "Formal" }], recommended: 0 },
      { header: "Length", question: "How long?", options: [{ label: "One line" }, { label: "A page" }] },
    ];
    const brief = { loop: "Write a note", requestText: "Write a hello note", decisions: ["In English"] };
    const data = JSON.stringify({ questions, brief });

    const raise = await create();
    const v = await say(raise, [reply("question", "Two things.", { data })]);
    expect(last(v)).toMatchObject({ kind: "question", data: { questions: [expect.objectContaining({ header: "Tone", recommended: 0 }), expect.objectContaining({ header: "Length" })] } });
    expect(v.briefs).toEqual([expect.objectContaining({ state: "pending", requestText: "Write a hello note", decisions: ["In English"], sharpness: "needs answers" })]);

    const builder = await create({ kind: "loop_builder", title: "Builder" });
    const b = await say(builder, [reply("question", "Two things.", { data })]);
    expect(last(b)).toMatchObject({ kind: "question" });
    expect(b.briefs).toEqual([]);
  });

  it("take a turn only when the Member writes, one at a time", async () => {
    const id = await create();
    const first = await send(id, `Slow.\n${script([{ run: "sleep 2" }, reply("question", "Done?")])}`);
    expect(first.statusCode).toBe(202);
    expect((await send(id, "Again")).statusCode).toBe(409);
    let v = await view(id);
    for (let i = 0; i < 200 && v.conversation.status !== "idle"; i++) {
      await new Promise((r) => setTimeout(r, 250));
      v = await view(id);
    }
    const settled = v.messages.length;
    await new Promise((r) => setTimeout(r, 3000));
    expect((await view(id)).messages.length).toBe(settled);
  });

  it("explain a missing model credential instead of thinking forever", async () => {
    await w.h.pool.query("update instance_settings set grilling_harness = 'claude-code', grilling_model = 'claude-sonnet-5-5'");
    try {
      const id = await create();
      const v = await say(id, [reply("question", "Unreachable")]);
      expect(v.conversation.status).toBe("idle");
      expect(last(v)).toMatchObject({ role: "system", kind: "error" });
      expect(last(v).text).toMatch(/no anthropic credential.*Admin → Harnesses and models/i);
      expect(await w.h.deps.launcher.list({ kind: "grilling", id })).toEqual([]);
    } finally {
      await w.h.pool.query("update instance_settings set grilling_harness = 'fake'");
    }
  });

  it("stop at the cap, allow Keep going once, and never reset it on resume", async () => {
    await w.h.pool.query("update instance_settings set grilling_cost_cap_usd = 0.5");
    try {
      const id = await create();
      let v = await say(id, [{ usage: { costUsd: 0.6 } }, reply("question", "Costly?")]);
      expect(v.conversation.cap).toBe("capped");
      expect((await send(id, "more")).statusCode).toBe(409);
      expect((await w.h.app.inject({ method: "POST", url: `/api/conversations/${id}/keep-going`, ...as(w.owner) })).statusCode).toBe(204);
      // The live session's native budget was fixed at its start: Keep going restarts it to take the new cap.
      expect((await view(id)).conversation).toMatchObject({ containerId: null, cap: "none" });
      await w.h.pool.query("update conversations set last_activity_at = now() where id = $1", [id]);
      const resumed = await say(id, [reply("question", "Carry on?")]);
      expect(last(resumed)).toMatchObject({ role: "grilling", text: "Carry on?" });
      const session = (await view(id)).conversation.sessionId;
      expect(session).toBe(v.conversation.sessionId);
      // The container idles out and comes back: the session resumes, the extension stays used.
      expect(await w.h.deps.grilling.stopIdle(new Date(Date.now() + 20 * 60_000))).toBeGreaterThanOrEqual(1);
      expect((await view(id)).conversation.containerId).toBeNull();
      v = await say(id, [{ usage: { costUsd: 1.1 } }, reply("question", "Still costly?")]);
      expect(v.conversation).toMatchObject({ sessionId: session, extensionUsed: true, cap: "ended" });
      expect(last(v)).toMatchObject({ role: "system", kind: "cap" });
      expect((await w.h.app.inject({ method: "POST", url: `/api/conversations/${id}/keep-going`, ...as(w.owner) })).statusCode).toBe(409);
    } finally {
      await w.h.pool.query("update instance_settings set grilling_cost_cap_usd = 3");
    }
  });

  it("can be renamed by their owner, to a non-blank title", async () => {
    const id = await create();
    const patch = (payload: Record<string, unknown>, who = w.owner) => w.h.app.inject({ method: "PATCH", url: `/api/conversations/${id}`, ...as(who), payload });
    expect((await patch({ title: "  Postgres migration  " })).statusCode).toBe(204);
    expect(((await view(id)).conversation as unknown as { title: string }).title).toBe("Postgres migration");
    expect((await patch({ title: "   " })).statusCode).toBe(400);
    expect((await patch({})).statusCode).toBe(400);
    expect((await patch({ title: "x".repeat(201) })).statusCode).toBe(400);
    expect((await w.h.pool.query("select title from conversations where id = $1", [id])).rows[0].title).toBe("Postgres migration");
  });

  it("restart the session when the Workspace changes", async () => {
    const id = await create({ workspaceId: null });
    const before = await say(id, [reply("question", "Which Workspace?")]);
    const res = await w.h.app.inject({ method: "PATCH", url: `/api/conversations/${id}`, ...as(w.owner), payload: { workspaceId: w.wsId } });
    expect(res.statusCode).toBe(204);
    expect((await view(id)).conversation).toMatchObject({ sessionId: null, containerId: null });
    const after = await say(id, [reply("question", "Now with repos?")]);
    expect(after.conversation.sessionId).not.toBe(before.conversation.sessionId);
    const [c] = await w.h.deps.launcher.list({ kind: "grilling", id });
    execFileSync("docker", ["exec", c!.id, "test", "-f", "/workspace/app/README.md"]);
  });
});

describe("Deleting a Conversation", () => {
  const del = (id: string, who = w.owner) => w.h.app.inject({ method: "DELETE", url: `/api/conversations/${id}`, ...as(who) });

  it("removes it, its pending Briefs and its Grilling container, for its owner only", async () => {
    const id = await create();
    await say(id, [reply("brief_update", "Noted.", { data: JSON.stringify({ loop: "Write a note", requestText: "A note", decisions: [] }) })]);
    expect((await w.h.deps.launcher.list({ kind: "grilling", id })).length).toBe(1);
    expect((await w.h.pool.query("select count(*)::int as n from briefs where conversation_id = $1 and state = 'pending'", [id])).rows[0].n).toBe(1);
    expect((await del(id, w.builder)).statusCode).toBe(404);
    expect((await del(id)).statusCode).toBe(204);
    expect((await w.h.app.inject({ method: "GET", url: `/api/conversations/${id}`, ...as(w.owner) })).statusCode).toBe(404);
    expect(await w.h.deps.launcher.list({ kind: "grilling", id })).toEqual([]);
    const { rows } = await w.h.pool.query("select count(*)::int as n from briefs where conversation_id = $1 or (state = 'pending' and request_text = 'A note')", [id]);
    expect(rows[0].n).toBe(0);
  });

  it("stops a turn that is still thinking", async () => {
    const id = await create();
    expect((await send(id, `Please.\n${script([{ run: "sleep 120" }, reply("question", "Late")])}`)).statusCode).toBe(202);
    for (let i = 0; i < 200 && (await w.h.deps.launcher.list({ kind: "grilling", id })).length === 0; i++) await new Promise((r) => setTimeout(r, 250));
    expect((await view(id)).conversation.status).toBe("thinking");
    expect((await del(id)).statusCode).toBe(204);
    expect(await w.h.deps.launcher.list({ kind: "grilling", id })).toEqual([]);
  });

  it("refuses while one of its Runs is live", async () => {
    const id = await create();
    const loopId = await w.createLoop("Hold on", { steps: [{ id: "hold", prompt: "Hold.", proof: [{ command: "true" }] }] });
    const runId = await w.raise(loopId, fakeScript([{ run: "sleep 120" }]));
    await w.h.pool.query("update runs set conversation_id = $1 where id = $2", [id, runId]);
    const res = await del(id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("run_live");
    await w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(w.owner) });
  });
});

describe("Conversation retention", () => {
  it("deletes the oldest idle Conversations past either limit, never one with an open Run", async () => {
    const member = await w.h.member("chatty", "contributor");
    await w.h.pool.query("update instance_settings set conversations_per_member = 3, conversation_idle_days = 90");
    try {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const { rows } = await w.h.pool.query("insert into conversations (member_id, harness, last_activity_at) values ($1, 'fake', now() - ($2 || ' days')::interval) returning id", [member.memberId, String(i)]);
        ids.push(rows[0].id);
      }
      const { rows: old } = await w.h.pool.query("insert into conversations (member_id, harness, last_activity_at) values ($1, 'fake', now() - interval '100 days') returning id", [member.memberId]);
      // The oldest beyond the count has an open Run: it stays.
      const loopRow = (await w.h.pool.query("select id from loops where name = 'Write a note'")).rows[0];
      const runId = await w.raise(loopRow.id, "Linked");
      await w.h.pool.query("update runs set conversation_id = $1, state = 'paused' where id = $2", [ids[4], runId]);
      const deleted = await w.h.deps.grilling.applyRetention();
      // The limits apply to every Member; this one's are the ones to check.
      const mine = new Set([...ids, old[0].id]);
      expect(deleted.filter((id) => mine.has(id)).sort()).toEqual([ids[3], old[0].id].sort());
      const left = (await w.h.pool.query("select id from conversations where member_id = $1", [member.memberId])).rows.map((r) => r.id);
      expect(left.sort()).toEqual([ids[0], ids[1], ids[2], ids[4]].sort());
      await w.h.pool.query("update runs set state = 'cancelled' where id = $1", [runId]);
    } finally {
      await w.h.pool.query("update instance_settings set conversations_per_member = 50");
    }
  });
});
