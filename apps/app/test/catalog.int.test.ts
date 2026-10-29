import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let admin: Session;
let builder: Session;
let maker: Session;
let other: Session;

const deployLoop = (name: string) => ({
  name,
  steps: [{ id: "ship", prompt: "Ship it", output: { summary: "string" }, proof: [{ schema: true }], gated: [{ action: "deploy", environment: "qa", ask: true }] }],
});

beforeAll(async () => {
  h = await startHarness();
  admin = await h.login("github", "first-admin");
  builder = await h.member("cat-builder", "builder");
  maker = await h.member("cat-maker", "contributor");
  other = await h.member("cat-other", "contributor");
});
afterAll(async () => {
  await h.stop();
});

const items = async (requestId: string) => (await h.pool.query("select recipient_id, state, run_id from inbox_items where catalog_request_id = $1 order by recipient_id", [requestId])).rows;
const answer = (who: Session, itemId: string, body: Record<string, unknown>) => h.app.inject({ method: "POST", url: `/api/inbox/${itemId}/answer`, ...as(who), payload: body });
const itemOf = async (who: Session, requestId: string) => (await h.pool.query("select id from inbox_items where catalog_request_id = $1 and recipient_id = $2", [requestId, who.memberId])).rows[0].id as string;

describe("Catalog requests", () => {
  let requestId: string;
  let loopId: string;
  let briefId: string;

  it("saving a Personal Loop that deploys asks every Builder and Admin, never the requester or a Run", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(maker), payload: { home: "personal", definition: deployLoop("Deploy notes") } });
    expect(res.statusCode, res.body).toBe(201);
    requestId = res.json().catalogRequestId;
    loopId = res.json().id;
    expect(requestId).toBeTruthy();
    const recipients = (await items(requestId)).map((r) => r.recipient_id).sort();
    expect(recipients).toEqual([admin.memberId, builder.memberId].sort());
    expect((await items(requestId)).every((r) => r.run_id === null && r.state === "open")).toBe(true);
    // A Brief on it waits for the Catalog from the next save on.
    const version = (await h.pool.query("select id from loop_versions where loop_id = $1", [loopId])).rows[0].id;
    briefId = (await h.pool.query("insert into briefs (loop_version_id, request_text, created_by, state) values ($1, 'Deploy the notes', $2, 'pending') returning id", [version, maker.memberId])).rows[0].id;
    const again = await h.app.inject({ method: "POST", url: `/api/loops/${loopId}/versions`, ...as(maker), payload: { definition: { ...deployLoop("Deploy notes"), description: "v2" } } });
    expect(again.json().catalogRequestId).toBe(requestId);
    expect((await h.pool.query("select state from briefs where id = $1", [briefId])).rows[0].state).toBe("waiting for catalog");
  });

  it("lets a deciding Builder open the requested Personal Loop, and nobody else", async () => {
    const page = (await h.app.inject({ method: "GET", url: `/api/loops/${loopId}`, ...as(builder) })).json();
    expect(page.catalogRequest).toMatchObject({ id: requestId, state: "open", itemId: expect.any(String) });
    expect((await h.app.inject({ method: "GET", url: `/api/loops/${loopId}`, ...as(other) })).statusCode).toBe(404);
  });

  it("is decided by the first to act: publishing with edits re-pins the waiting Brief and closes the request for all", async () => {
    const builderItem = await itemOf(builder, requestId);
    const adminItem = await itemOf(admin, requestId);
    expect((await answer(maker, builderItem, { action: "publish" })).statusCode).toBe(403);
    expect((await answer(builder, builderItem, { action: "turn_down" })).statusCode).toBe(400);
    const published = await answer(admin, adminItem, { action: "publish", definition: deployLoop("Deploy notes (Catalog)") });
    expect(published.statusCode, published.body).toBeLessThan(300);
    expect((await answer(builder, builderItem, { action: "turn_down", note: "late" })).statusCode).toBe(409);
    expect(Object.fromEntries((await items(requestId)).map((r) => [r.recipient_id, r.state]))).toEqual({ [admin.memberId]: "answered", [builder.memberId]: "cancelled" });
    const catalog = (await h.pool.query("select l.id, v.id as version_id from loops l join loop_versions v on v.loop_id = l.id where l.name = 'Deploy notes (Catalog)' and l.home = 'catalog'")).rows[0];
    expect(catalog).toBeTruthy();
    expect((await h.pool.query("select state, loop_version_id from briefs where id = $1", [briefId])).rows[0]).toEqual({ state: "pending", loop_version_id: catalog.version_id });
    const fyi = (await h.pool.query("select payload from inbox_items where recipient_id = $1 and kind = 'catalog_outcome'", [maker.memberId])).rows[0].payload;
    expect(fyi).toMatchObject({ outcome: "published", publishedLoopId: catalog.id });
  });

  it("lapses after 7 days, which counts as a turn-down", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(maker), payload: { home: "personal", definition: deployLoop("Deploy later") } });
    const id = res.json().catalogRequestId as string;
    expect(await h.deps.catalog.lapse(new Date())).toBe(0);
    expect(await h.deps.catalog.lapse(new Date(Date.now() + 8 * 86_400_000))).toBe(1);
    expect((await h.pool.query("select state from catalog_requests where id = $1", [id])).rows[0].state).toBe("lapsed");
    expect((await items(id)).every((r) => r.state === "expired")).toBe(true);
    const outcomes = (await h.pool.query("select payload from inbox_items where recipient_id = $1 and kind = 'catalog_outcome' order by created_at", [maker.memberId])).rows.map((r) => r.payload.outcome);
    expect(outcomes).toEqual(["published", "lapsed"]);
  });
});
