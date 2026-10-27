import { index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const tokenKindEnum = pgEnum("token_kind", ["gateway", "proxy"]);

/**
 * Per-container credentials: the runner's gateway token and the Harness's model
 * proxy token. Only their sha256 is stored. Issued per container start, revoked on stop.
 */
export const containerTokens = pgTable(
  "container_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerKind: text("owner_kind").notNull(),
    ownerId: text("owner_id").notNull(),
    kind: tokenKindEnum("kind").notNull(),
    hash: text("hash").notNull(),
    /** Proxy tokens: the credential and models they may use. */
    scope: jsonb("scope").$type<Record<string, unknown>>().notNull().default({}),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
  },
  (t) => [uniqueIndex("container_tokens_hash").on(t.hash), index("container_tokens_owner").on(t.ownerKind, t.ownerId)],
);

/** Append-only Run events, written in the same transaction as the state change they describe. */
export const runEvents = pgTable(
  "run_events",
  {
    runId: uuid("run_id").notNull(),
    seq: integer("seq").notNull(),
    /** Runner events keep the runner's seq; one-loop's own events take the next free one. */
    source: text("source").notNull().default("runner"),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.seq] })],
);

/** The runner's own sequence, kept apart from one-loop's events so replays stay idempotent. */
export const runnerCursors = pgTable(
  "runner_cursors",
  {
    ownerKind: text("owner_kind").notNull(),
    ownerId: text("owner_id").notNull(),
    lastSeq: integer("last_seq").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ownerKind, t.ownerId] })],
);
