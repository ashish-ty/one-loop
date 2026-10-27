import { and, eq, isNull, schema, sql, type Db } from "@one-loop/db";
import type { Identity, OAuthTokens } from "@one-loop/git-providers";
import type { InstallConfig } from "../config.js";
import type { Cipher } from "../crypto.js";

export type AdmitResult = { ok: true; memberId: string } | { ok: false; reason: "not_invited" | "removed" };

/**
 * Decides whether a git-host identity may log in: an existing Member, a pending
 * Invite, or the first Admin named in the install config. Nobody else.
 */
export async function admitLogin(db: Db, config: InstallConfig, cipher: Cipher, identity: Identity, tokens: OAuthTokens): Promise<AdmitResult> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [existing] = await tx
      .select()
      .from(schema.members)
      .where(and(eq(schema.members.host, identity.host), eq(schema.members.hostUserId, identity.hostUserId)))
      .limit(1);

    let memberId: string;
    if (existing) {
      if (existing.removedAt) return { ok: false, reason: "removed" } as const;
      await tx
        .update(schema.members)
        .set({ username: identity.username, displayName: identity.name, avatarUrl: identity.avatarUrl, noreplyEmail: identity.noreplyEmail, lastSeenAt: now })
        .where(eq(schema.members.id, existing.id));
      memberId = existing.id;
    } else {
      const username = identity.username.toLowerCase();
      const [invite] = await tx
        .select()
        .from(schema.invites)
        .where(and(eq(schema.invites.host, identity.host), eq(schema.invites.username, username), isNull(schema.invites.acceptedAt), isNull(schema.invites.revokedAt)))
        .orderBy(sql`${schema.invites.createdAt} desc`)
        .limit(1);
      const isFirstAdmin = config.firstAdmin.host === identity.host && config.firstAdmin.username.toLowerCase() === username;
      if (!invite && !isFirstAdmin) return { ok: false, reason: "not_invited" } as const;
      const [created] = await tx
        .insert(schema.members)
        .values({
          host: identity.host,
          hostUserId: identity.hostUserId,
          username: identity.username,
          displayName: identity.name,
          noreplyEmail: identity.noreplyEmail,
          avatarUrl: identity.avatarUrl,
          role: invite ? invite.role : "admin",
          lastSeenAt: now,
        })
        .returning({ id: schema.members.id });
      memberId = created!.id;
      if (invite) {
        await tx.update(schema.invites).set({ acceptedAt: now, acceptedMemberId: memberId }).where(eq(schema.invites.id, invite.id));
      }
    }

    const sealed = {
      accessTokenEnc: cipher.encrypt(tokens.accessToken),
      refreshTokenEnc: tokens.refreshToken ? cipher.encrypt(tokens.refreshToken) : null,
      expiresAt: tokens.expiresAt,
      updatedAt: now,
    };
    await tx
      .insert(schema.memberCredentials)
      .values({ memberId, ...sealed })
      .onConflictDoUpdate({ target: schema.memberCredentials.memberId, set: sealed });
    return { ok: true, memberId } as const;
  });
}
