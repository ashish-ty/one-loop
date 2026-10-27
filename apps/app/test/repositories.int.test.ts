import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let ghAdmin: Session;
let glAdmin: Session;
beforeAll(async () => {
  h = await startHarness();
  ghAdmin = await h.login("github", "first-admin");
  h.fake.github.addRepo({ fullPath: "acme/web", defaultBranch: "main" });
  h.fake.github.addRepo({ fullPath: "acme/api", defaultBranch: "trunk" });
  glAdmin = await h.member("gl-admin", "admin", "gitlab");
  h.fake.gitlab.addRepo({ fullPath: "grp/svc", defaultBranch: "main", members: { "gl-admin": 40, "gl-admin-2": 40 } });
  h.fake.gitlab.addRepo({ fullPath: "grp/readonly", defaultBranch: "main", members: { "gl-admin": 20 } });
});
afterAll(async () => {
  await h.stop();
});

type Available = { host: string; externalId: string; fullPath: string; defaultBranch: string; connected: boolean };

describe("GitHub", () => {
  it("lists the App installation's repositories, with a link to change the installation", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(ghAdmin) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { repositories: Available[]; manageUrl: string };
    expect(body.repositories.map((r) => r.fullPath).sort()).toEqual(["acme/api", "acme/web"]);
    expect(body.manageUrl).toContain("/apps/one-loop-test/installations/new");
  });

  it("connects one and lists it as ok", async () => {
    const avail = (await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(ghAdmin) })).json().repositories as Available[];
    const api = avail.find((r) => r.fullPath === "acme/api")!;
    const res = await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(ghAdmin), payload: { host: "github", externalId: api.externalId } });
    expect(res.statusCode).toBe(201);
    const list = (await h.app.inject({ method: "GET", url: "/api/admin/repositories", ...as(ghAdmin) })).json().repositories;
    expect(list).toEqual([expect.objectContaining({ fullPath: "acme/api", defaultBranch: "trunk", state: "ok", host: "github", connectedByUsername: "first-admin" })]);
    const again = (await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(ghAdmin) })).json().repositories as Available[];
    expect(again.find((r) => r.fullPath === "acme/api")?.connected).toBe(true);
  });

  it("refuses a repository the installation can't reach", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(ghAdmin), payload: { host: "github", externalId: "999999" } });
    expect(res.statusCode).toBe(404);
  });
});

describe("GitLab", () => {
  let repoId: string;

  it("lists only projects the Admin can push to", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=gitlab", ...as(glAdmin) });
    expect((res.json().repositories as Available[]).map((r) => r.fullPath)).toEqual(["grp/svc"]);
  });

  it("needs the Admin to be logged in through GitLab", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=gitlab", ...as(ghAdmin) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("needs_gitlab_login");
  });

  it("stores the connecting Admin's token, encrypted, as the Repository's credential (ADR 0029)", async () => {
    const avail = (await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=gitlab", ...as(glAdmin) })).json().repositories as Available[];
    const res = await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(glAdmin), payload: { host: "gitlab", externalId: avail[0]!.externalId } });
    expect(res.statusCode).toBe(201);
    repoId = res.json().repository.id;
    const cred = await h.deps.repoCredentials.forBuild(repoId);
    expect(cred?.accessToken).toMatch(/^glo_/);
    const { rows } = await h.pool.query("select value_enc from secrets where owner_id = $1", [repoId]);
    expect(rows[0].value_enc).not.toContain("glo_");
  });

  it("marks the Repository needs reconnecting when its Admin is removed, and Reconnect fixes it", async () => {
    await h.app.inject({ method: "POST", url: `/api/admin/members/${glAdmin.memberId}/remove`, ...as(ghAdmin) });
    await new Promise((r) => setTimeout(r, 100));
    const list = (await h.app.inject({ method: "GET", url: "/api/admin/repositories", ...as(ghAdmin) })).json().repositories as Array<{ id: string; state: string }>;
    expect(list.find((r) => r.id === repoId)?.state).toBe("needs_reconnecting");

    const other = await h.member("gl-admin-2", "admin", "gitlab");
    const res = await h.app.inject({ method: "POST", url: `/api/admin/repositories/${repoId}/reconnect`, ...as(other) });
    expect(res.statusCode).toBe(200);
    const after = (await h.app.inject({ method: "GET", url: "/api/admin/repositories", ...as(other) })).json().repositories as Array<{ id: string; state: string; connectedByUsername: string }>;
    expect(after.find((r) => r.id === repoId)).toMatchObject({ state: "ok", connectedByUsername: "gl-admin-2" });
  });

  it("marks the Repository needs reconnecting when its token can't be refreshed", async () => {
    await h.pool.query("update secrets set meta = jsonb_set(meta, '{expiresAt}', '\"2000-01-01T00:00:00Z\"') where owner_id = $1", [repoId]);
    h.fake.gitlab.revokeUser("gl-admin-2");
    await expect(h.deps.repoCredentials.forBuild(repoId)).rejects.toThrow(/needs reconnecting/);
    const list = (await h.app.inject({ method: "GET", url: "/api/admin/repositories", ...as(ghAdmin) })).json().repositories as Array<{ id: string; state: string }>;
    expect(list.find((r) => r.id === repoId)?.state).toBe("needs_reconnecting");
  });

  it("disconnects a Repository, auditing it", async () => {
    const res = await h.app.inject({ method: "DELETE", url: `/api/admin/repositories/${repoId}`, ...as(ghAdmin) });
    expect(res.statusCode).toBe(200);
    const { rowCount } = await h.pool.query("select 1 from secrets where owner_id = $1", [repoId]);
    expect(rowCount).toBe(0);
    const audit = (await h.app.inject({ method: "GET", url: "/api/admin/audit?recordType=repository", ...as(ghAdmin) })).json().events as Array<{ action: string }>;
    expect(audit.map((e) => e.action)).toEqual(expect.arrayContaining(["repository.connected", "repository.reconnected", "repository.disconnected"]));
  });
});

describe("access", () => {
  it("only Admins connect or disconnect; every Member can list connected Repositories", async () => {
    const builder = await h.member("repo-builder", "builder");
    expect((await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(builder) })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(builder), payload: { host: "github", externalId: "1" } })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "GET", url: "/api/repositories", ...as(builder) })).statusCode).toBe(200);
  });
});
