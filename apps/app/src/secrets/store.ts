import { and, eq, isNull, schema, type Db } from "@one-loop/db";
import { audit } from "../audit.js";
import type { Cipher } from "../crypto.js";

export type SecretScope = "harness_credential" | "setup_secret" | "run_secret" | "environment_secret" | "system";

export const MIN_SECRET_LENGTH = 8;

export interface SecretKey {
  scope: SecretScope;
  ownerId: string | null;
  name: string;
}

export interface SecretSummary {
  id: string;
  scope: SecretScope;
  ownerId: string | null;
  name: string;
  last4: string;
  meta: Record<string, string | null>;
  updatedAt: Date;
  updatedByUsername: string | null;
}

export class SecretTooShortError extends Error {
  constructor() {
    super(`A secret must be at least ${MIN_SECRET_LENGTH} characters, so redaction can find it.`);
  }
}

const ownerIs = (ownerId: string | null) => (ownerId === null ? isNull(schema.secrets.ownerId) : eq(schema.secrets.ownerId, ownerId));

/**
 * Write-only secrets: set, replace, delete, list summaries. Plain values leave
 * only through reveal(), for the model proxy, the launcher and the runner bootstrap.
 */
export class SecretsStore {
  constructor(
    private readonly db: Db,
    private readonly cipher: Cipher,
  ) {}

  async set(key: SecretKey, value: string, actorId: string | null, meta: Record<string, string | null> = {}): Promise<void> {
    if (value.length < MIN_SECRET_LENGTH) throw new SecretTooShortError();
    const now = new Date();
    const sealed = { valueEnc: this.cipher.encrypt(value), last4: value.slice(-4), meta, updatedAt: now, updatedBy: actorId };
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.secrets)
        .values({ ...key, ...sealed })
        .onConflictDoUpdate({ target: [schema.secrets.scope, schema.secrets.ownerId, schema.secrets.name], set: sealed })
        .returning({ id: schema.secrets.id });
      await audit(tx, { actorId, action: "secret.set", recordType: "secret", recordId: row!.id, details: { name: key.name, scope: key.scope, ownerId: key.ownerId } });
    });
  }

  async delete(key: SecretKey, actorId: string | null): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(schema.secrets)
        .where(and(eq(schema.secrets.scope, key.scope), ownerIs(key.ownerId), eq(schema.secrets.name, key.name)))
        .returning({ id: schema.secrets.id });
      if (!row) return false;
      await audit(tx, { actorId, action: "secret.deleted", recordType: "secret", recordId: row.id, details: { name: key.name, scope: key.scope, ownerId: key.ownerId } });
      return true;
    });
  }

  async list(scope: SecretScope, ownerId: string | null): Promise<SecretSummary[]> {
    const rows = await this.db
      .select({ s: schema.secrets, username: schema.members.username })
      .from(schema.secrets)
      .leftJoin(schema.members, eq(schema.secrets.updatedBy, schema.members.id))
      .where(and(eq(schema.secrets.scope, scope), ownerIs(ownerId)))
      .orderBy(schema.secrets.name);
    return rows.map(({ s, username }) => ({ id: s.id, scope: s.scope, ownerId: s.ownerId, name: s.name, last4: s.last4, meta: s.meta, updatedAt: s.updatedAt, updatedByUsername: username }));
  }

  async reveal(key: SecretKey): Promise<string | null> {
    const [row] = await this.db
      .select({ valueEnc: schema.secrets.valueEnc })
      .from(schema.secrets)
      .where(and(eq(schema.secrets.scope, key.scope), ownerIs(key.ownerId), eq(schema.secrets.name, key.name)));
    return row ? this.cipher.decrypt(row.valueEnc) : null;
  }

  /** Every plain value in a scope, for redaction and for handing secrets to a container. */
  async revealAll(scope: SecretScope, ownerId: string | null): Promise<Array<{ name: string; value: string; meta: Record<string, string | null> }>> {
    const rows = await this.db.select().from(schema.secrets).where(and(eq(schema.secrets.scope, scope), ownerIs(ownerId)));
    return rows.map((r) => ({ name: r.name, value: this.cipher.decrypt(r.valueEnc), meta: r.meta }));
  }
}
