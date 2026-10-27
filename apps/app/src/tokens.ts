import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, schema, type Db } from "@one-loop/db";
import type { Owner } from "@one-loop/protocol";

export type TokenKind = "gateway" | "proxy";

const hash = (raw: string) => createHash("sha256").update(raw).digest("hex");

export interface TokenRecord {
  id: string;
  owner: Owner;
  kind: TokenKind;
  scope: Record<string, unknown>;
}

/** Per-container tokens: issued on each container start, revoked on stop, pause or cancel. */
export class TokenStore {
  constructor(private readonly db: Db) {}

  async issue(owner: Owner, kind: TokenKind, scope: Record<string, unknown> = {}): Promise<string> {
    const raw = `ol${kind === "gateway" ? "g" : "p"}_${randomBytes(32).toString("base64url")}`;
    await this.db.insert(schema.containerTokens).values({ ownerKind: owner.kind, ownerId: owner.id, kind, hash: hash(raw), scope });
    return raw;
  }

  async verify(raw: string | undefined, kind: TokenKind): Promise<TokenRecord | null> {
    if (!raw) return null;
    const [row] = await this.db
      .select()
      .from(schema.containerTokens)
      .where(and(eq(schema.containerTokens.hash, hash(raw)), eq(schema.containerTokens.kind, kind), isNull(schema.containerTokens.revokedAt)));
    if (!row) return null;
    return { id: row.id, owner: { kind: row.ownerKind as Owner["kind"], id: row.ownerId }, kind: row.kind, scope: row.scope };
  }

  /** Why a token no longer works, for a clear error; null if it was never issued. */
  async revokedReason(raw: string, kind: TokenKind): Promise<string | null> {
    const [row] = await this.db.select().from(schema.containerTokens).where(and(eq(schema.containerTokens.hash, hash(raw)), eq(schema.containerTokens.kind, kind)));
    return row?.revokedAt ? (row.revokedReason ?? "revoked") : null;
  }

  async revoke(owner: Owner, kind: TokenKind | "all", reason: string): Promise<void> {
    const where = [eq(schema.containerTokens.ownerKind, owner.kind), eq(schema.containerTokens.ownerId, owner.id), isNull(schema.containerTokens.revokedAt)];
    if (kind !== "all") where.push(eq(schema.containerTokens.kind, kind));
    await this.db.update(schema.containerTokens).set({ revokedAt: new Date(), revokedReason: reason }).where(and(...where));
  }

  async revokeToken(id: string, reason: string): Promise<void> {
    await this.db.update(schema.containerTokens).set({ revokedAt: new Date(), revokedReason: reason }).where(eq(schema.containerTokens.id, id));
  }
}
