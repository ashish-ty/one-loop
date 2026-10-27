import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, schema, type Db } from "@one-loop/db";
import type { CurrentMember } from "./access.js";

export const SESSION_COOKIE = "ol_session";
export const SESSION_TTL_MS = 14 * 24 * 3600_000;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(db: Db, memberId: string): Promise<{ token: string; csrfToken: string }> {
  const token = randomBytes(32).toString("base64url");
  const csrfToken = randomBytes(24).toString("base64url");
  await db.insert(schema.sessions).values({ id: hash(token), memberId, csrfToken, expiresAt: new Date(Date.now() + SESSION_TTL_MS) });
  return { token, csrfToken };
}

export interface ResolvedSession {
  member: CurrentMember;
  csrfToken: string;
  sessionId: string;
}

/** Looks a cookie up. Removed Members have no sessions: removal deletes them, and this check is a backstop. */
export async function resolveSession(db: Db, token: string | undefined): Promise<ResolvedSession | null> {
  if (!token) return null;
  const rows = await db
    .select({ sessionId: schema.sessions.id, csrfToken: schema.sessions.csrfToken, id: schema.members.id, role: schema.members.role, username: schema.members.username })
    .from(schema.sessions)
    .innerJoin(schema.members, eq(schema.sessions.memberId, schema.members.id))
    .where(and(eq(schema.sessions.id, hash(token)), gt(schema.sessions.expiresAt, new Date()), isNull(schema.members.removedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return { sessionId: row.sessionId, csrfToken: row.csrfToken, member: { id: row.id, role: row.role, username: row.username } };
}

export async function deleteSession(db: Db, sessionId: string): Promise<void> {
  await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
}

export async function deleteMemberSessions(db: Db, memberId: string): Promise<void> {
  await db.delete(schema.sessions).where(eq(schema.sessions.memberId, memberId));
}
