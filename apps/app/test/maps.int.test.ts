import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let ana: Session;
let bo: Session;

beforeAll(async () => {
  h = await startHarness();
  await h.login("github", "first-admin");
  ana = await h.member("map-ana", "contributor");
  bo = await h.member("map-bo", "contributor");
}, 300_000);
afterAll(async () => {
  await h?.stop();
});

type Ticket = { id: string; number: number; question: string; type: string; state: string; style: string; depth: number; waitingOn: string[]; canClaim: boolean; claimedBy: { username: string } | null; gist: string | null };
type MapView = { map: { title: string; state: string; owner: { username: string }; conversationId: string | null; fog: Array<{ id: string; text: string }>; outOfScope: Array<{ text: string; reason: string }>; decisions: Array<{ number: number; gist: string }>; allClosed: boolean }; tickets: Ticket[] };

const post = (s: Session, url: string, payload: unknown = {}) => h.app.inject({ method: "POST", url, ...as(s), payload: payload as Record<string, unknown> });
const view = async (id: string, s: Session = ana) => (await h.app.inject({ method: "GET", url: `/api/maps/${id}`, ...as(s) })).json() as MapView;
const byNumber = (v: MapView, n: number) => v.tickets.find((t) => t.number === n)!;

async function newMap(body: Record<string, unknown>): Promise<string> {
  const res = await post(ana, "/api/maps", body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id;
}

describe("Maps and Task Tickets", () => {
  it("draw the blocking graph: depths, styles and the frontier", async () => {
    const id = await newMap({
      title: "Billing",
      destination: "Invoices go out monthly",
      tickets: [{ question: "Which provider?", type: "research" }, { question: "Tax rules?", type: "task" }, { question: "Invoice layout?", blockedBy: [1, 2] }],
      fog: ["Refunds"],
    });
    const v = await view(id);
    expect(v.map).toMatchObject({ title: "Billing", state: "open", owner: { username: "map-ana" }, allClosed: false });
    expect(v.map.fog.map((f) => f.text)).toEqual(["Refunds"]);
    expect(v.tickets.map((t) => [t.number, t.type, t.depth, t.style, t.canClaim])).toEqual([
      [1, "research", 0, "frontier", true],
      [2, "task", 0, "frontier", true],
      [3, "grilling", 1, "blocked", false],
    ]);
    expect(byNumber(v, 3).waitingOn).toHaveLength(2);
    const list = (await h.app.inject({ method: "GET", url: "/api/maps?mine=1", ...as(ana) })).json().maps;
    expect(list.find((m: { id: string }) => m.id === id)).toMatchObject({ open: 3, ready: 2, mine: true });
    expect((await h.app.inject({ method: "GET", url: "/api/maps?mine=1", ...as(bo) })).json().maps.find((m: { id: string }) => m.id === id)).toBeUndefined();
  });

  it("refuse a blocker that isn't earlier on the Map", async () => {
    expect((await post(ana, "/api/maps", { title: "Bad", destination: "x", tickets: [{ question: "a", blockedBy: [2] }, { question: "b" }] })).statusCode).toBe(400);
    expect((await post(ana, "/api/maps", { title: "Bad", destination: "x", tickets: [{ question: "a", blockedBy: [1] }] })).statusCode).toBe(400);
  });

  it("let only the claimer work and resolve a Task; blocked Tickets can't be claimed", async () => {
    const id = await newMap({ title: "Launch", destination: "Ship v2", tickets: [{ question: "Check the DNS", type: "task" }, { question: "Pick a date", type: "task", blockedBy: [1] }] });
    const [dns, date] = (await view(id)).tickets;
    expect((await post(bo, `/api/tickets/${date!.id}/claim`)).json()).toMatchObject({ error: "blocked" });
    expect((await post(bo, `/api/tickets/${dns!.id}/claim`)).statusCode).toBe(200);
    expect((await post(ana, `/api/tickets/${dns!.id}/claim`)).json()).toMatchObject({ error: "claimed" });
    const seen = byNumber(await view(id, ana), 1);
    expect(seen).toMatchObject({ style: "claimed", canClaim: false, claimedBy: { username: "map-bo" } });

    const task = { checklist: [{ text: "Point the apex", done: true }], facts: "TTL is 300" };
    expect((await h.app.inject({ method: "PUT", url: `/api/tickets/${dns!.id}/task`, ...as(ana), payload: task })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "PUT", url: `/api/tickets/${dns!.id}/task`, ...as(bo), payload: task })).statusCode).toBe(200);
    const resolution = { answer: "DNS is ready.", gist: "DNS ready, TTL 300", changes: [] };
    expect((await post(ana, `/api/tickets/${dns!.id}/resolve`, resolution)).json()).toMatchObject({ error: "not_claimer" });
    expect((await post(ana, `/api/tickets/${dns!.id}/out-of-scope`, { reason: "no" })).json()).toMatchObject({ error: "claimed" });
    expect((await post(bo, `/api/tickets/${dns!.id}/resolve`, resolution)).statusCode).toBe(200);

    const v = await view(id);
    expect(byNumber(v, 1)).toMatchObject({ state: "closed", style: "resolved", gist: "DNS ready, TTL 300" });
    expect(byNumber(v, 2)).toMatchObject({ style: "frontier", canClaim: true });
    expect(v.map.decisions).toEqual([{ ticketId: dns!.id, number: 1, gist: "DNS ready, TTL 300" }]);
  });

  it("release a claim back to the frontier", async () => {
    const id = await newMap({ title: "Release", destination: "x", tickets: [{ question: "a", type: "task" }] });
    const [t] = (await view(id)).tickets;
    await post(bo, `/api/tickets/${t!.id}/claim`);
    expect((await post(ana, `/api/tickets/${t!.id}/release`)).statusCode).toBe(403);
    expect((await post(bo, `/api/tickets/${t!.id}/release`)).statusCode).toBe(200);
    expect(byNumber(await view(id), 1)).toMatchObject({ style: "frontier", claimedBy: null });
  });

  it("let only one of two racing claims win", async () => {
    const id = await newMap({ title: "Race", destination: "x", tickets: [{ question: "a", type: "task" }] });
    const [t] = (await view(id)).tickets;
    const codes = (await Promise.all([post(ana, `/api/tickets/${t!.id}/claim`), post(bo, `/api/tickets/${t!.id}/claim`)])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
  });

  it("rule an open, unclaimed Ticket out of scope, which unblocks what waited on it", async () => {
    const id = await newMap({ title: "Scope", destination: "x", tickets: [{ question: "Support IE11?", type: "task" }, { question: "Polyfills", type: "task", blockedBy: [1] }] });
    const [ie] = (await view(id)).tickets;
    expect((await post(bo, `/api/tickets/${ie!.id}/out-of-scope`, { reason: " " })).statusCode).toBe(400);
    expect((await post(bo, `/api/tickets/${ie!.id}/out-of-scope`, { reason: "Nobody uses it" })).statusCode).toBe(200);
    const v = await view(id);
    expect(byNumber(v, 1)).toMatchObject({ state: "out_of_scope", style: "out_of_scope" });
    expect(byNumber(v, 2).canClaim).toBe(true);
    expect(v.map.outOfScope).toEqual([{ text: "Support IE11?", reason: "Nobody uses it", ticketId: ie!.id }]);
  });

  it("apply ticked Map changes with the resolution in one transaction: new Tickets clear fog", async () => {
    const id = await newMap({ title: "Changes", destination: "x", tickets: [{ question: "Scope it", type: "task" }], fog: ["Refunds", "Exports"] });
    const v0 = await view(id);
    const [t] = v0.tickets;
    const refunds = v0.map.fog.find((f) => f.text === "Refunds")!;
    await post(ana, `/api/tickets/${t!.id}/claim`);
    // A bad change rolls the whole resolution back.
    const bad = await post(ana, `/api/tickets/${t!.id}/resolve`, { answer: "a", gist: "g", changes: [{ kind: "add_ticket", question: "q", blockedBy: ["00000000-0000-0000-0000-000000000000"] }] });
    expect(bad.statusCode).toBe(400);
    expect(byNumber(await view(id), 1).state).toBe("open");
    const res = await post(ana, `/api/tickets/${t!.id}/resolve`, {
      answer: "Refunds need a policy.",
      gist: "Refunds are in",
      changes: [
        { kind: "add_ticket", question: "Refund policy?", type: "grilling", blockedBy: [t!.id], fogId: refunds.id },
        { kind: "out_of_scope", text: "Crypto payments", reason: "Not this year" },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    const v = await view(id);
    expect(v.map.fog.map((f) => f.text)).toEqual(["Exports"]);
    expect(v.map.outOfScope).toEqual([{ text: "Crypto payments", reason: "Not this year", ticketId: null }]);
    expect(byNumber(v, 2)).toMatchObject({ question: "Refund policy?", type: "grilling", depth: 1, style: "frontier" });
  });

  it("let the owner add Tickets and fog by hand, and offer the end once every Ticket is closed", async () => {
    const id = await newMap({ title: "Hand", destination: "x" });
    expect((await view(id)).map.allClosed).toBe(false);
    expect((await post(bo, `/api/maps/${id}/tickets`, { question: "q", type: "task" })).statusCode).toBe(403);
    expect((await post(ana, `/api/maps/${id}/tickets`, { question: "q", type: "task" })).statusCode).toBe(201);
    expect((await post(ana, `/api/maps/${id}/fog`, { text: "Mobile" })).statusCode).toBe(200);
    const [t] = (await view(id)).tickets;
    await post(ana, `/api/tickets/${t!.id}/out-of-scope`, { reason: "dropped" });
    expect((await view(id)).map.allClosed).toBe(true);
  });

  it("create a Map from a Conversation's proposal, owned by the Member and linked to it", async () => {
    const { rows } = await h.pool.query("insert into conversations (member_id, harness, stage) values ($1, 'fake', 'proposed_map') returning id", [ana.memberId]);
    const conv = rows[0].id as string;
    expect((await post(ana, `/api/conversations/${conv}/map`)).json()).toMatchObject({ error: "no_proposal" });
    await h.pool.query("insert into conversation_messages (conversation_id, role, kind, text, data) values ($1, 'grilling', 'map_proposal', 'A Map', $2)", [conv, JSON.stringify({ title: "Search", destination: "Search works", tickets: [{ question: "Which engine?", type: "research", blockedBy: [] }], fog: [] })]);
    expect((await post(bo, `/api/conversations/${conv}/map`)).statusCode).toBe(404);
    const res = await post(ana, `/api/conversations/${conv}/map`, { proposal: { title: "Search (edited)", destination: "Search works", tickets: [{ question: "Which engine?", type: "research" }] } });
    expect(res.statusCode, res.body).toBe(201);
    const v = await view(res.json().id);
    expect(v.map).toMatchObject({ title: "Search (edited)", owner: { username: "map-ana" }, conversationId: conv });
    const c = (await h.pool.query("select stage, map_id from conversations where id = $1", [conv])).rows[0];
    expect(c).toEqual({ stage: "done", map_id: res.json().id });
  });

  it("send a proposal back to Questions with Not a Map, keep grilling", async () => {
    const { rows } = await h.pool.query("insert into conversations (member_id, harness, stage) values ($1, 'fake', 'proposed_map') returning id", [ana.memberId]);
    expect((await post(ana, `/api/conversations/${rows[0].id}/keep-grilling`)).statusCode).toBe(204);
    expect((await h.pool.query("select stage from conversations where id = $1", [rows[0].id])).rows[0].stage).toBe("questions");
    expect((await post(ana, `/api/conversations/${rows[0].id}/keep-grilling`)).statusCode).toBe(409);
  });
});
