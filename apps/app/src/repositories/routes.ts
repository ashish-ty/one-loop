import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { localRepoPathSchema } from "@one-loop/protocol";
import { and, eq, schema } from "@one-loop/db";
import type { GitHost, RepoRef, UserAuth } from "@one-loop/git-providers";
import { audit } from "../audit.js";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";

const hostSchema = z.enum(["github", "gitlab"]);

export async function repositoryRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const { db } = deps;

  /** GitLab lists and connects as the Admin themself, so they must have logged in through GitLab. */
  async function actingUser(memberId: string, host: GitHost, reply: FastifyReply): Promise<UserAuth | null | false> {
    if (host === "github") return null;
    const cred = await deps.memberCredentials.get(memberId).catch(() => null);
    if (!cred || cred.host !== "gitlab") {
      void fail(reply, 409, "needs_gitlab_login", "Log in through GitLab to connect GitLab Repositories; they act with your token.");
      return false;
    }
    return cred;
  }

  async function available(host: GitHost, user: UserAuth | null): Promise<RepoRef[]> {
    const provider = deps.providers[host];
    if (!provider) return [];
    return provider.listRepos({ canPush: true, user: user ?? undefined });
  }

  async function listConnected() {
    const rows = await db
      .select({ r: schema.repositories, username: schema.members.username })
      .from(schema.repositories)
      .leftJoin(schema.members, eq(schema.members.id, schema.repositories.connectedBy))
      .orderBy(schema.repositories.fullPath);
    return rows.map(({ r: repo, username }) => ({
      id: repo.id,
      host: repo.host,
      fullPath: repo.fullPath,
      defaultBranch: repo.defaultBranch,
      state: repo.state,
      connectedByUsername: username,
      createdAt: repo.createdAt,
      workspaces: [] as Array<{ id: string; name: string }>,
    }));
  }

  r.get("/api/repositories", { config: { access: "member" } }, async () => ({ repositories: await listConnected() }));
  r.get("/api/admin/repositories", { config: { access: "repositories.connect" } }, async () => ({ repositories: await listConnected() }));

  r.get("/api/admin/repositories/available", { config: { access: "repositories.connect" }, schema: { querystring: z.object({ host: hostSchema }) } }, async (req, reply) => {
    const user = await actingUser(member(req).id, req.query.host, reply);
    if (user === false) return reply;
    const repos = await available(req.query.host, user);
    const connected = await db.select({ externalId: schema.repositories.externalId }).from(schema.repositories).where(eq(schema.repositories.host, req.query.host));
    const ids = new Set(connected.map((c) => c.externalId));
    const gh = deps.config.github;
    return {
      repositories: repos.map((x) => ({ host: x.host, externalId: x.externalId, fullPath: x.fullPath, defaultBranch: x.defaultBranch, connected: ids.has(x.externalId) })),
      manageUrl: req.query.host === "github" && gh ? `${gh.webUrl}/apps/${gh.appSlug}/installations/new` : null,
    };
  });

  /** A repo on this host, by its path; the launcher checks it's a repo and finds its default branch (ADR 0032). */
  r.post("/api/admin/repositories/local", { config: { access: "repositories.connect" }, schema: { body: z.object({ path: localRepoPathSchema }) } }, async (req, reply) => {
    const path = req.body.path.replace(/\/+$/, "");
    const [existing] = await db.select().from(schema.repositories).where(and(eq(schema.repositories.host, "local"), eq(schema.repositories.externalId, path)));
    if (existing) return fail(reply, 409, "already_connected", `${path} is already connected.`);
    const found = await deps.launcher.inspectLocalRepo({ path });
    if (!found.ok || !found.defaultBranch) return fail(reply, 400, "not_a_repo", found.problem ?? `${path} isn't a git repository one-loop can use.`);
    const [created] = await db
      .insert(schema.repositories)
      .values({ host: "local", externalId: path, fullPath: path, defaultBranch: found.defaultBranch, cloneUrl: `file://${path}`, connectedBy: member(req).id })
      .returning();
    await audit(db, { actorId: member(req).id, action: "repository.connected", recordType: "repository", recordId: created!.id, details: { host: "local", fullPath: path } });
    return reply.code(201).send({ repository: { id: created!.id, fullPath: created!.fullPath, host: created!.host, state: created!.state } });
  });

  r.post("/api/admin/repositories", { config: { access: "repositories.connect" }, schema: { body: z.object({ host: hostSchema, externalId: z.string().min(1) }) } }, async (req, reply) => {
    const me = member(req);
    const user = await actingUser(me.id, req.body.host, reply);
    if (user === false) return reply;
    const repo = (await available(req.body.host, user)).find((x) => x.externalId === req.body.externalId);
    if (!repo) return fail(reply, 404, "not_reachable", "one-loop can't reach that repository with push access.");
    const [existing] = await db.select().from(schema.repositories).where(and(eq(schema.repositories.host, repo.host), eq(schema.repositories.externalId, repo.externalId)));
    if (existing) return fail(reply, 409, "already_connected", `${repo.fullPath} is already connected.`);
    const [created] = await db
      .insert(schema.repositories)
      .values({ host: repo.host, externalId: repo.externalId, fullPath: repo.fullPath, defaultBranch: repo.defaultBranch, cloneUrl: repo.cloneUrl, connectedBy: me.id })
      .returning();
    if (repo.host === "gitlab") {
      const tokens = await deps.memberCredentials.tokens(me.id);
      if (tokens) await deps.repoCredentials.store(created!.id, tokens, me.id);
    }
    await audit(db, { actorId: me.id, action: "repository.connected", recordType: "repository", recordId: created!.id, details: { host: repo.host, fullPath: repo.fullPath } });
    return reply.code(201).send({ repository: { id: created!.id, fullPath: created!.fullPath, host: created!.host, state: created!.state } });
  });

  r.post("/api/admin/repositories/:id/reconnect", { config: { access: "repositories.connect" }, schema: { params: z.object({ id: z.string().uuid() }) } }, async (req, reply) => {
    const me = member(req);
    const [repo] = await db.select().from(schema.repositories).where(eq(schema.repositories.id, req.params.id));
    if (!repo) return fail(reply, 404, "not_found", "No such Repository.");
    const user = await actingUser(me.id, repo.host, reply);
    if (user === false) return reply;
    const reachable = (await available(repo.host, user)).some((x) => x.externalId === repo.externalId);
    if (!reachable) return fail(reply, 409, "not_reachable", `You can't push to ${repo.fullPath}, so your token can't be its credential.`);
    if (repo.host === "gitlab") {
      const tokens = await deps.memberCredentials.tokens(me.id);
      if (tokens) await deps.repoCredentials.store(repo.id, tokens, me.id);
    }
    await db.update(schema.repositories).set({ state: "ok", connectedBy: me.id }).where(eq(schema.repositories.id, repo.id));
    await audit(db, { actorId: me.id, action: "repository.reconnected", recordType: "repository", recordId: repo.id, details: { fullPath: repo.fullPath } });
    return { ok: true };
  });

  r.delete("/api/admin/repositories/:id", { config: { access: "repositories.connect" }, schema: { params: z.object({ id: z.string().uuid() }) } }, async (req, reply) => {
    const me = member(req);
    const [repo] = await db.select().from(schema.repositories).where(eq(schema.repositories.id, req.params.id));
    if (!repo) return fail(reply, 404, "not_found", "No such Repository.");
    await deps.repoCredentials.remove(repo.id, me.id);
    await db.delete(schema.repositories).where(eq(schema.repositories.id, repo.id));
    await audit(db, { actorId: me.id, action: "repository.disconnected", recordType: "repository", recordId: repo.id, details: { fullPath: repo.fullPath } });
    return { ok: true };
  });
}

/** A removed Admin's GitLab token stops being a Repository credential. */
export function subscribeRepositoryEvents(deps: AppDeps): void {
  deps.events.on("member.removed", async ({ memberId }) => {
    await deps.db
      .update(schema.repositories)
      .set({ state: "needs_reconnecting" })
      .where(and(eq(schema.repositories.connectedBy, memberId), eq(schema.repositories.host, "gitlab")));
  });
}
