import type { GitHost } from "@one-loop/git-providers";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ROLES } from "@one-loop/domain";
import { aliasedTable, and, count, desc, eq, isNull, schema, type SQL } from "@one-loop/db";
import { audit } from "../audit.js";
import { member } from "../auth/plugin.js";
import { deleteMemberSessions } from "../auth/sessions.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";

const roleSchema = z.enum(ROLES);
const idParams = z.object({ id: z.string().uuid() });

function inviteState(i: { acceptedAt: Date | null; revokedAt: Date | null }): "pending" | "accepted" | "revoked" {
  if (i.revokedAt) return "revoked";
  return i.acceptedAt ? "accepted" : "pending";
}

export async function memberRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const { db } = deps;
  const hosts = (Object.keys(deps.providers) as GitHost[]).filter((h): h is "github" | "gitlab" => h !== "local");

  async function activeAdmins(): Promise<number> {
    const [row] = await db.select({ n: count() }).from(schema.members).where(and(eq(schema.members.role, "admin"), isNull(schema.members.removedAt)));
    return row?.n ?? 0;
  }

  r.get("/api/admin/members", { config: { access: "members.manage" } }, async () => {
    const rows = await db.select().from(schema.members).orderBy(schema.members.displayName);
    return {
      members: rows.map((m) => ({
        id: m.id,
        host: m.host,
        username: m.username,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
        role: m.role,
        lastSeenAt: m.lastSeenAt,
        removedAt: m.removedAt,
      })),
    };
  });

  r.patch("/api/admin/members/:id", { config: { access: "members.manage" }, schema: { params: idParams, body: z.object({ role: roleSchema }) } }, async (req, reply) => {
    const [target] = await db.select().from(schema.members).where(eq(schema.members.id, req.params.id));
    if (!target || target.removedAt) return fail(reply, 404, "not_found", "No such Member.");
    if (target.role === req.body.role) return { ok: true };
    if (target.role === "admin" && (await activeAdmins()) <= 1) return fail(reply, 409, "last_admin", "The Instance needs at least one Admin.");
    await db.transaction(async (tx) => {
      await tx.update(schema.members).set({ role: req.body.role }).where(eq(schema.members.id, target.id));
      await audit(tx, { actorId: member(req).id, action: "member.role_changed", recordType: "member", recordId: target.id, details: { username: target.username, from: target.role, to: req.body.role } });
    });
    return { ok: true };
  });

  r.post("/api/admin/members/:id/remove", { config: { access: "members.manage" }, schema: { params: idParams } }, async (req, reply) => {
    const [target] = await db.select().from(schema.members).where(eq(schema.members.id, req.params.id));
    if (!target || target.removedAt) return fail(reply, 404, "not_found", "No such Member.");
    if (target.role === "admin" && (await activeAdmins()) <= 1) return fail(reply, 409, "last_admin", "The Instance needs at least one Admin.");
    await db.transaction(async (tx) => {
      await tx.update(schema.members).set({ removedAt: new Date() }).where(eq(schema.members.id, target.id));
      await audit(tx, { actorId: member(req).id, action: "member.removed", recordType: "member", recordId: target.id, details: { username: target.username } });
    });
    await deleteMemberSessions(db, target.id);
    deps.events.emit("member.removed", { memberId: target.id, removedBy: member(req).id });
    return { ok: true };
  });

  r.get("/api/admin/invites", { config: { access: "members.manage" } }, async () => {
    const rows = await db.select().from(schema.invites).orderBy(desc(schema.invites.createdAt));
    return { invites: rows.map((i) => ({ id: i.id, host: i.host, username: i.username, role: i.role, createdAt: i.createdAt, state: inviteState(i) })) };
  });

  r.post(
    "/api/admin/invites",
    { config: { access: "members.manage" }, schema: { body: z.object({ host: z.enum(["github", "gitlab"]), username: z.string().trim().min(1).max(100), role: roleSchema }) } },
    async (req, reply) => {
      const { host, role } = req.body;
      const username = req.body.username.toLowerCase();
      if (!hosts.includes(host)) return fail(reply, 400, "host_not_configured", `This Instance doesn't use ${host}.`);
      const [pending] = await db
        .select({ id: schema.invites.id })
        .from(schema.invites)
        .where(and(eq(schema.invites.host, host), eq(schema.invites.username, username), isNull(schema.invites.acceptedAt), isNull(schema.invites.revokedAt)));
      if (pending) return fail(reply, 409, "already_invited", `${username} already has a pending Invite.`);
      const invite = await db.transaction(async (tx) => {
        const [created] = await tx.insert(schema.invites).values({ host, username, role, invitedBy: member(req).id }).returning();
        await audit(tx, { actorId: member(req).id, action: "invite.created", recordType: "invite", recordId: created!.id, details: { host, username, role } });
        return created!;
      });
      return reply.code(201).send({ invite: { id: invite.id, host, username, role, createdAt: invite.createdAt, state: "pending" } });
    },
  );

  r.post("/api/admin/invites/:id/revoke", { config: { access: "members.manage" }, schema: { params: idParams } }, async (req, reply) => {
    const [invite] = await db.select().from(schema.invites).where(eq(schema.invites.id, req.params.id));
    if (!invite || inviteState(invite) !== "pending") return fail(reply, 404, "not_found", "No pending Invite with that id.");
    await db.transaction(async (tx) => {
      await tx.update(schema.invites).set({ revokedAt: new Date() }).where(eq(schema.invites.id, invite.id));
      await audit(tx, { actorId: member(req).id, action: "invite.revoked", recordType: "invite", recordId: invite.id, details: { host: invite.host, username: invite.username } });
    });
    return { ok: true };
  });

  const actor = aliasedTable(schema.members, "actor");
  r.get(
    "/api/admin/audit",
    {
      config: { access: "audit.read" },
      schema: { querystring: z.object({ actorId: z.string().uuid().optional(), recordType: z.string().optional(), recordId: z.string().optional(), action: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }) },
    },
    async (req) => {
      const q = req.query;
      const where: SQL[] = [];
      if (q.actorId) where.push(eq(schema.auditEvents.actorId, q.actorId));
      if (q.recordType) where.push(eq(schema.auditEvents.recordType, q.recordType));
      if (q.recordId) where.push(eq(schema.auditEvents.recordId, q.recordId));
      if (q.action) where.push(eq(schema.auditEvents.action, q.action));
      const rows = await db
        .select({ e: schema.auditEvents, actorUsername: actor.username })
        .from(schema.auditEvents)
        .leftJoin(actor, eq(schema.auditEvents.actorId, actor.id))
        .where(where.length ? and(...where) : undefined)
        .orderBy(desc(schema.auditEvents.at))
        .limit(q.limit);
      return { events: rows.map(({ e, actorUsername }) => ({ ...e, actorUsername: actorUsername ?? "one-loop" })) };
    },
  );
}
