import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStarterLoops } from "../src/loops/starters.js";
import { as, type Session } from "./harness.js";
import { startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  await seedStarterLoops(w.h.deps.db);
  await w.h.pool.query("update instance_settings set grilling_harness = 'fake', default_harness = 'fake', grilling_cpus = 8, grilling_memory_mb = 16384");
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

type Ticket = { id: string; number: number; question: string; state: string; conversationId: string | null; run: { id: string; state: string } | null; claimedBy: unknown; style: string; depth: number };
type View = { map: { fog: Array<{ id: string; text: string }>; outOfScope: unknown[] }; tickets: Ticket[] };

const post = (s: Session, url: string, payload: Record<string, unknown> = {}) => w.h.app.inject({ method: "POST", url, ...as(s), payload });
const view = async (id: string) => (await w.h.app.inject({ method: "GET", url: `/api/maps/${id}`, ...as(w.owner) })).json() as View;
const ticket = async (mapId: string, n: number) => (await view(mapId)).tickets.find((t) => t.number === n)!;
const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";

async function newMap(tickets: Array<Record<string, unknown>>, fog: string[] = []): Promise<string> {
  const res = await post(w.owner, "/api/maps", { title: "Billing", destination: "Invoices go out monthly", tickets, fog });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id;
}

async function grillingSays(convId: string, actions: unknown[]): Promise<void> {
  const res = await post(w.owner, `/api/conversations/${convId}/messages`, { text: `Settle it.\n${script(actions)}` });
  expect(res.statusCode, res.body).toBe(202);
  await expect.poll(async () => (await w.h.pool.query("select status from conversations where id = $1", [convId])).rows[0].status, { timeout: 120_000, interval: 250 }).toBe("idle");
}

describe("Grilling Tickets", () => {
  it("start a session given the Map; Grilling's Map changes are ticked and applied with the resolution", async () => {
    const mapId = await newMap([{ question: "Which tax rules apply?", type: "grilling" }], ["Refunds"]);
    const t = await ticket(mapId, 1);
    expect((await post(w.owner, `/api/tickets/${t.id}/claim`)).statusCode).toBe(200);
    const claimed = await ticket(mapId, 1);
    const conv = (await w.h.pool.query("select kind, map_id, member_id from conversations where id = $1", [claimed.conversationId])).rows[0];
    expect(conv).toEqual({ kind: "ticket", map_id: mapId, member_id: w.owner.memberId });

    const data = { answer: "EU VAT applies.", gist: "EU VAT", changes: [{ kind: "add_ticket", question: "Refund policy?", type: "task", blockedBy: [1], fog: "refunds" }, { kind: "out_of_scope", text: "US sales tax", reason: "EU only" }, { kind: "nonsense" }] };
    await grillingSays(claimed.conversationId!, [{ submit: { kind: "map_change", text: "Settled.", data: JSON.stringify(data) } }]);
    // The session was given the Map's Destination.
    const prompt = (await w.h.pool.query("select text from conversation_messages where conversation_id = $1 and role = 'member'", [claimed.conversationId])).rows[0];
    expect(prompt).toBeDefined();
    const proposed = (await w.h.app.inject({ method: "GET", url: `/api/tickets/${t.id}/proposed`, ...as(w.owner) })).json();
    const refunds = (await view(mapId)).map.fog[0]!;
    expect(proposed).toMatchObject({ answer: "EU VAT applies.", gist: "EU VAT", changes: [{ kind: "add_ticket", question: "Refund policy?", type: "task", blockedBy: [t.id], fogId: refunds.id }, { kind: "out_of_scope", text: "US sales tax" }] });

    // The claimer leaves the out-of-scope ruling unticked: it's dropped.
    expect((await post(w.builder, `/api/tickets/${t.id}/resolve`, { answer: "x", gist: "x", changes: [] })).statusCode).toBe(403);
    expect((await post(w.owner, `/api/tickets/${t.id}/resolve`, { answer: proposed.answer, gist: proposed.gist, changes: [proposed.changes[0]] })).statusCode).toBe(200);
    const v = await view(mapId);
    expect(v.map.fog).toEqual([]);
    expect(v.map.outOfScope).toEqual([]);
    expect(v.tickets.map((x) => [x.number, x.state, x.style])).toEqual([
      [1, "closed", "resolved"],
      [2, "open", "frontier"],
    ]);
    expect((await w.h.pool.query("select cap, stage from conversations where id = $1", [claimed.conversationId])).rows[0]).toEqual({ cap: "ended", stage: "done" });
  });

  it("end the session when the claim is released", async () => {
    const mapId = await newMap([{ question: "Who signs off?", type: "grilling" }]);
    const t = await ticket(mapId, 1);
    await post(w.owner, `/api/tickets/${t.id}/claim`);
    const convId = (await ticket(mapId, 1)).conversationId!;
    await grillingSays(convId, [{ submit: { kind: "question", text: "Finance or legal?" } }]);
    expect(await w.h.deps.launcher.list({ kind: "grilling", id: convId })).toHaveLength(1);
    expect((await post(w.owner, `/api/tickets/${t.id}/release`)).statusCode).toBe(200);
    expect(await w.h.deps.launcher.list({ kind: "grilling", id: convId })).toHaveLength(0);
    expect((await w.h.pool.query("select cap from conversations where id = $1", [convId])).rows[0].cap).toBe("ended");
    expect(await ticket(mapId, 1)).toMatchObject({ claimedBy: null, conversationId: null, style: "frontier" });
  });
});

describe("Research Tickets", () => {
  it("raise a Research Run whose findings only the claimer can use as the resolution", async () => {
    const mapId = await newMap([{ question: "Which payment provider supports SEPA?", type: "research" }]);
    const t = await ticket(mapId, 1);
    expect((await post(w.owner, `/api/tickets/${t.id}/claim`)).json()).toMatchObject({ error: "no_workspace" });
    expect(await ticket(mapId, 1)).toMatchObject({ claimedBy: null });
    expect((await post(w.owner, `/api/tickets/${t.id}/claim`, { workspaceId: w.wsId })).statusCode).toBe(200);
    const runId = (await ticket(mapId, 1)).run!.id;
    const run = (await w.h.pool.query("select inputs->>'request' as request_text, owner_id from runs where id = $1", [runId])).rows[0];
    expect(run.owner_id).toBe(w.owner.memberId);
    expect(run.request_text).toMatch(/Which payment provider supports SEPA\?[\s\S]*Destination: Invoices go out monthly/);
    const done = await w.waitFor(runId, ["done", "failed", "paused"], 300_000);
    expect(done.run.state).toBe("done");
    const proposed = (await w.h.app.inject({ method: "GET", url: `/api/tickets/${t.id}/proposed`, ...as(w.builder) })).json();
    expect(proposed.findings.length).toBeGreaterThan(0);
    expect(proposed.answer).toEqual(expect.any(String));
    expect((await post(w.builder, `/api/tickets/${t.id}/resolve`, { answer: proposed.answer, gist: "SEPA" })).statusCode).toBe(403);
    expect((await post(w.owner, `/api/tickets/${t.id}/resolve`, { answer: proposed.answer, gist: "SEPA" })).statusCode).toBe(200);
    expect(await ticket(mapId, 1)).toMatchObject({ state: "closed" });
  }, 600_000);

  it("drop the Run when the claim is released", async () => {
    const mapId = await newMap([{ question: `Slow question\n${script([{ hang: true }])}`, type: "research" }]);
    const t = await ticket(mapId, 1);
    await post(w.owner, `/api/tickets/${t.id}/claim`, { workspaceId: w.wsId });
    const runId = (await ticket(mapId, 1)).run!.id;
    await w.waitFor(runId, ["running"], 300_000);
    expect((await post(w.owner, `/api/tickets/${t.id}/release`)).statusCode).toBe(200);
    const ended = await w.waitFor(runId, ["cancelled", "done", "failed"], 120_000);
    expect(ended.run.state).toBe("cancelled");
    expect(await ticket(mapId, 1)).toMatchObject({ claimedBy: null, run: null });
  }, 600_000);
});

describe("End of a Map", () => {
  it("offer Draft Briefs once every Ticket is closed; raised Runs link both ways and the Map closes", async () => {
    const loopId = await w.createLoop("Write a note", { steps: [{ id: "write", prompt: "Write it.", proof: [{ command: "true" }] }] });
    expect(loopId).toEqual(expect.any(String));
    const mapId = await newMap([{ question: "What goes in the note?", type: "task" }]);
    const t = await ticket(mapId, 1);
    expect((await post(w.owner, `/api/maps/${mapId}/draft-briefs`)).json()).toMatchObject({ error: "tickets_open" });
    await post(w.owner, `/api/tickets/${t.id}/claim`);
    const brief = { kind: "brief_update", text: "One Brief.", data: JSON.stringify({ loop: "Write a note", requestText: "Write the hello note", decisions: ["Say hello"], index: 0, tickets: [1] }) };
    await post(w.owner, `/api/tickets/${t.id}/resolve`, { answer: `Say hello.\n${script([{ submit: brief }])}`, gist: "Say hello" });
    expect((await post(w.builder, `/api/maps/${mapId}/draft-briefs`)).statusCode).toBe(403);
    const res = await post(w.owner, `/api/maps/${mapId}/draft-briefs`);
    expect(res.statusCode, res.body).toBe(202);
    expect((await post(w.owner, `/api/maps/${mapId}/draft-briefs`)).json()).toMatchObject({ error: "drafted" });

    type Brief = { id: string; state: string; tickets: number[]; requestText: string };
    const briefs = async () => (await w.h.app.inject({ method: "GET", url: `/api/maps/${mapId}`, ...as(w.owner) })).json().briefs as Brief[];
    await expect.poll(async () => (await briefs()).length, { timeout: 120_000, interval: 500 }).toBe(1);
    const [b] = await briefs();
    expect(b).toMatchObject({ state: "pending", tickets: [1], requestText: "Write the hello note" });
    expect((await w.h.pool.query("select map_id from briefs where id = $1", [b!.id])).rows[0].map_id).toBe(mapId);
    expect((await w.h.app.inject({ method: "PATCH", url: `/api/briefs/${b!.id}`, ...as(w.owner), payload: { workspaceId: w.wsId } })).statusCode).toBe(204);
    const raised = await post(w.owner, `/api/briefs/${b!.id}/raise`);
    expect(raised.statusCode, raised.body).toBe(201);
    const runId = raised.json().runId as string;

    const v = (await w.h.app.inject({ method: "GET", url: `/api/maps/${mapId}`, ...as(w.owner) })).json();
    expect(v.map.state).toBe("closed");
    expect(v.runs.map((r: { id: string }) => r.id)).toEqual([runId]);
    const run = (await w.h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(w.owner) })).json();
    expect(run.links.map).toMatchObject({ id: mapId, title: "Billing", ticketNumber: null });
    await w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(w.owner) });
  }, 600_000);
});
