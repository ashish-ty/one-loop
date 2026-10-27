import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness } from "./harness.js";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

describe("invite-only login", () => {
  it("lets the first Admin from the install config log in with no Invite", async () => {
    const s = await h.login("github", "first-admin");
    const me = await h.app.inject({ method: "GET", url: "/api/me", ...as(s) });
    expect(me.json().member).toMatchObject({ username: "first-admin", role: "admin", host: "github" });
  });

  it("refuses a login whose username has no Invite", async () => {
    const res = await h.loginRaw("github", "stranger");
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/login?error=not_invited");
    expect(res.cookies.find((c) => c.name === "ol_session")).toBeUndefined();
    const { rowCount } = await h.pool.query("select 1 from members where username = 'stranger'");
    expect(rowCount).toBe(0);
  });

  it("accepts an Invite, creating a Member with its Role, case-insensitively", async () => {
    await h.pool.query("insert into invites (host, username, role) values ('gitlab', 'newbuilder', 'builder')");
    const s = await h.login("gitlab", "NewBuilder");
    const me = await h.app.inject({ method: "GET", url: "/api/me", ...as(s) });
    expect(me.json().member).toMatchObject({ role: "builder", host: "gitlab" });
    const { rows } = await h.pool.query("select accepted_at from invites where username = 'newbuilder'");
    expect(rows[0].accepted_at).not.toBeNull();
  });

  it("stores the Member's git-host tokens encrypted", async () => {
    const s = await h.member("tokenholder", "contributor", "gitlab");
    const { rows } = await h.pool.query("select access_token_enc from member_credentials where member_id = $1", [s.memberId]);
    expect(rows[0].access_token_enc).toMatch(/^v1:/);
    expect(rows[0].access_token_enc).not.toContain("glo_");
  });

  it("refuses a revoked Invite", async () => {
    await h.pool.query("insert into invites (host, username, role, revoked_at) values ('github', 'revoked', 'contributor', now())");
    const res = await h.loginRaw("github", "revoked");
    expect(res.headers.location).toBe("/login?error=not_invited");
  });

  it("refuses a removed Member", async () => {
    const s = await h.member("leaver", "contributor");
    await h.pool.query("update members set removed_at = now() where id = $1", [s.memberId]);
    const res = await h.loginRaw("github", "leaver");
    expect(res.headers.location).toBe("/login?error=removed");
  });

  it("refuses a callback whose state doesn't match", async () => {
    const res = await h.app.inject({ method: "GET", url: "/auth/callback/github?code=x&state=forged", cookies: { ol_oauth_state: "other" } });
    expect(res.headers.location).toBe("/login?error=state");
  });

  it("refuses an unknown host", async () => {
    const res = await h.app.inject({ method: "GET", url: "/auth/login/bitbucket" });
    expect(res.statusCode).toBe(404);
  });

  it("lists the configured hosts for the login page", async () => {
    const res = await h.app.inject({ method: "GET", url: "/auth/hosts" });
    expect(res.json()).toEqual({ hosts: ["github", "gitlab"] });
  });
});

describe("sessions", () => {
  it("sets an HTTP-only, secure, SameSite session cookie", async () => {
    const res = await h.loginRaw("github", "first-admin");
    const cookie = res.cookies.find((c) => c.name === "ol_session");
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    expect(res.headers.location).toBe("/");
  });

  it("answers /api/me with 401 without a session", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/me" });
    expect(res.statusCode).toBe(401);
  });

  it("requires the CSRF token on state-changing requests", async () => {
    const s = await h.member("csrfuser", "contributor");
    const bad = await h.app.inject({ method: "POST", url: "/auth/logout", cookies: { ol_session: s.cookie } });
    expect(bad.statusCode).toBe(403);
    const ok = await h.app.inject({ method: "POST", url: "/auth/logout", ...as(s) });
    expect(ok.statusCode).toBe(204);
    const after = await h.app.inject({ method: "GET", url: "/api/me", ...as(s) });
    expect(after.statusCode).toBe(401);
  });
});
