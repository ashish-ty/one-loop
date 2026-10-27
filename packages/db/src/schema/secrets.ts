import { jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { members } from "./people.js";

export const secretScopeEnum = pgEnum("secret_scope", ["harness_credential", "setup_secret", "run_secret", "environment_secret", "system"]);

/** Encrypted under the master key (AES-256-GCM). Values are write-only; only last4 is ever shown. */
export const secrets = pgTable(
  "secrets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scope: secretScopeEnum("scope").notNull(),
    /** The Workspace or Environment it belongs to; null for Instance-wide. */
    ownerId: uuid("owner_id"),
    name: text("name").notNull(),
    valueEnc: text("value_enc").notNull(),
    last4: text("last4").notNull(),
    /** Non-secret settings stored beside the value, e.g. an LLM gateway base URL. */
    meta: jsonb("meta").$type<Record<string, string | null>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => members.id),
  },
  (t) => [unique("secrets_scope_owner_name").on(t.scope, t.ownerId, t.name).nullsNotDistinct()],
);
