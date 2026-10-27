import { eq, schema, type Db } from "@one-loop/db";
import type { GitHost, GitProvider, OAuthTokens, UserAuth } from "@one-loop/git-providers";
import type { Cipher } from "../crypto.js";

/** Refresh a token this long before it expires, so a git command never races its expiry. */
export const REFRESH_MARGIN_MS = 10 * 60_000;

export function needsRefresh(expiresAt: Date | null, now = Date.now()): boolean {
  return expiresAt !== null && expiresAt.getTime() - now < REFRESH_MARGIN_MS;
}

/** A Member's own git-host tokens, refreshed on use. GitLab Runs and MRs act with them. */
export class MemberCredentials {
  constructor(
    private readonly db: Db,
    private readonly cipher: Cipher,
    private readonly providers: Partial<Record<GitHost, GitProvider>>,
  ) {}

  async get(memberId: string): Promise<(UserAuth & { host: GitHost }) | null> {
    const [row] = await this.db
      .select({ c: schema.memberCredentials, host: schema.members.host })
      .from(schema.memberCredentials)
      .innerJoin(schema.members, eq(schema.members.id, schema.memberCredentials.memberId))
      .where(eq(schema.memberCredentials.memberId, memberId));
    if (!row) return null;
    let tokens: OAuthTokens = {
      accessToken: this.cipher.decrypt(row.c.accessTokenEnc),
      refreshToken: row.c.refreshTokenEnc ? this.cipher.decrypt(row.c.refreshTokenEnc) : null,
      expiresAt: row.c.expiresAt,
    };
    const provider = this.providers[row.host];
    if (provider && needsRefresh(tokens.expiresAt) && tokens.refreshToken) {
      tokens = await provider.refresh(tokens);
      await this.db
        .update(schema.memberCredentials)
        .set({
          accessTokenEnc: this.cipher.encrypt(tokens.accessToken),
          refreshTokenEnc: tokens.refreshToken ? this.cipher.encrypt(tokens.refreshToken) : null,
          expiresAt: tokens.expiresAt,
          updatedAt: new Date(),
        })
        .where(eq(schema.memberCredentials.memberId, memberId));
    }
    return { host: row.host, accessToken: tokens.accessToken };
  }

  /** The raw token pair, for handing a Member's credential to a Repository (ADR 0029). */
  async tokens(memberId: string): Promise<OAuthTokens | null> {
    await this.get(memberId);
    const [row] = await this.db.select().from(schema.memberCredentials).where(eq(schema.memberCredentials.memberId, memberId));
    if (!row) return null;
    return {
      accessToken: this.cipher.decrypt(row.accessTokenEnc),
      refreshToken: row.refreshTokenEnc ? this.cipher.decrypt(row.refreshTokenEnc) : null,
      expiresAt: row.expiresAt,
    };
  }
}
