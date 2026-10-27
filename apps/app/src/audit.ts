import { schema, type Db } from "@one-loop/db";

export interface AuditEntry {
  actorId: string | null;
  action: string;
  recordType: string;
  recordId: string;
  /** Never a secret value: names, scopes and before/after of plain fields only. */
  details?: Record<string, unknown>;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function audit(db: Db | Tx, entry: AuditEntry): Promise<void> {
  await db.insert(schema.auditEvents).values({ ...entry, details: entry.details ?? {} });
}
