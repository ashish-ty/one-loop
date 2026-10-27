import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let admin: Session;
beforeAll(async () => {
  h = await startHarness();
  admin = await h.login("github", "first-admin");
});
afterAll(async () => {
  await h.stop();
});

const auditFor = async (action: string) =>
  (await h.app.inject({ method: "GET", url: `/api/admin/audit?action=${action}`, ...as(admin) })).json().events as Array<Record<string, unknown>>;

describe("Invites", () => {
  it("creates an Invite and writes an audit event", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/admin/invites", ...as(admin), payload: { host: "github", username: "Dev-One", role: "contributor" } });
    expect(res.statusCode).toBe(201);
    expect(res.json().invite).toMatchObject({ username: "dev-one", role: "contributor", state: "pending" });
    const events = await auditFor("invite.created");
    expect(events[0]).toMatchObject({ actorUsername: "first-admin", recordType: "invite" });
  });

  it("refuses a second pending Invite for the same username", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/admin/invites", ...as(admin), payload: { host: "github", username: "dev-one", role: "builder" } });
    expect(res.statusCode).toBe(409);
  });

  it("refuses an Invite on a host the Instance doesn't use, or with a bad Role", async () => {
    const h2 = await h.app.inject({ method: "POST", url: "/api/admin/invites", ...as(admin), payload: { host: "bitbucket", username: "x", role: "contributor" } });
    expect(h2.statusCode).toBe(400);
    const r2 = await h.app.inject({ method: "POST", url: "/api/admin/invites", ...as(admin), payload: { host: "github", username: "x", role: "owner" } });
    expect(r2.statusCode).toBe(400);
  });

  it("revokes an Invite so it can't be used", async () => {
    const created = await h.app.inject({ method: "POST", url: "/api/admin/invites", ...as(admin), payload: { host: "github", username: "temp", role: "contributor" } });
    const id = created.json().invite.id as string;
    const res = await h.app.inject({ method: "POST", url: `/api/admin/invites/${id}/revoke`, ...as(admin) });
    expect(res.statusCode).toBe(200);
    expect((await h.loginRaw("github", "temp")).headers.location).toBe("/login?error=not_invited");
    expect(await auditFor("invite.revoked")).toHaveLength(1);
  });

  it("lists Invites with their state", async () => {
    await h.login("github", "dev-one");
    const res = await h.app.inject({ method: "GET", url: "/api/admin/invites", ...as(admin) });
    const states = Object.fromEntries((res.json().invites as Array<{ username: string; state: string }>).map((i) => [i.username, i.state]));
    expect(states).toMatchObject({ "dev-one": "accepted", temp: "revoked" });
  });
});

describe("Members", () => {
  it("lists Members with Role and last seen", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/admin/members", ...as(admin) });
    const rows = res.json().members as Array<{ username: string; role: string; lastSeenAt: string | null }>;
    expect(rows.find((m) => m.username === "first-admin")).toMatchObject({ role: "admin" });
    expect(rows.every((m) => m.lastSeenAt)).toBe(true);
  });

  it("changes a Role and audits it", async () => {
    const dev = await h.member("dev-two", "contributor");
    const res = await h.app.inject({ method: "PATCH", url: `/api/admin/members/${dev.memberId}`, ...as(admin), payload: { role: "builder" } });
    expect(res.statusCode).toBe(200);
    const me = await h.app.inject({ method: "GET", url: "/api/me", ...as(dev) });
    expect(me.json().member.role).toBe("builder");
    expect((await auditFor("member.role_changed"))[0]).toMatchObject({ details: { from: "contributor", to: "builder" } });
  });

  it("won't demote or remove the last Admin", async () => {
    const demote = await h.app.inject({ method: "PATCH", url: `/api/admin/members/${admin.memberId}`, ...as(admin), payload: { role: "builder" } });
    expect(demote.statusCode).toBe(409);
    const remove = await h.app.inject({ method: "POST", url: `/api/admin/members/${admin.memberId}/remove`, ...as(admin) });
    expect(remove.statusCode).toBe(409);
  });

  it("removing a Member ends their sessions, blocks login, and raises the member.removed event", async () => {
    const leaver = await h.member("leaver", "contributor");
    const listener = vi.fn();
    h.deps.events.on("member.removed", listener);
    const res = await h.app.inject({ method: "POST", url: `/api/admin/members/${leaver.memberId}/remove`, ...as(admin) });
    expect(res.statusCode).toBe(200);
    expect(listener).toHaveBeenCalledWith({ memberId: leaver.memberId, removedBy: admin.memberId });
    expect((await h.app.inject({ method: "GET", url: "/api/me", ...as(leaver) })).statusCode).toBe(401);
    expect((await h.loginRaw("github", "leaver")).headers.location).toBe("/login?error=removed");
    expect(await auditFor("member.removed")).toHaveLength(1);
  });

  it("is Admin-only", async () => {
    const builder = await h.member("some-builder", "builder");
    for (const [method, url] of [["GET", "/api/admin/members"], ["GET", "/api/admin/invites"], ["GET", "/api/admin/audit"]] as const) {
      expect((await h.app.inject({ method, url, ...as(builder) })).statusCode).toBe(403);
    }
  });
});

describe("Audit", () => {
  it("filters by Member and by record, newest first", async () => {
    const all = await h.app.inject({ method: "GET", url: `/api/admin/audit?actorId=${admin.memberId}`, ...as(admin) });
    const events = all.json().events as Array<{ at: string; actorUsername: string }>;
    expect(events.length).toBeGreaterThan(3);
    expect(events.every((e) => e.actorUsername === "first-admin")).toBe(true);
    expect(new Date(events[0]!.at) >= new Date(events.at(-1)!.at)).toBe(true);
    const one = events[0] as unknown as { recordType: string; recordId: string };
    const byRecord = await h.app.inject({ method: "GET", url: `/api/admin/audit?recordType=${one.recordType}&recordId=${one.recordId}`, ...as(admin) });
    expect((byRecord.json().events as unknown[]).length).toBeGreaterThan(0);
  });
});
