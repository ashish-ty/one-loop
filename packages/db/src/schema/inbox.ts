import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { members } from "./people.js";
import { runs } from "./runs.js";

/**
 * A Member's Inbox: Needs-you items a paused Run or a Catalog request waits on, and FYI
 * items about what happened. A Run has at most one open Needs-you item (ADR 0012).
 */
export const inboxItems = pgTable(
  "inbox_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => members.id),
    tier: text("tier").notNull(),
    /** needs_you: approve, answer, raise_budget, stop_rule, catalog_request. fyi: run_done, run_failed, run_cancelled, expiry_warning, ... */
    kind: text("kind").notNull(),
    runId: uuid("run_id").references(() => runs.id),
    catalogRequestId: uuid("catalog_request_id"),
    /** open, answered, expired, cancelled for Needs-you; unread, read for FYI. */
    state: text("state").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    answer: jsonb("answer").$type<Record<string, unknown>>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    warnedAt: timestamp("warned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("inbox_recipient").on(t.recipientId, t.state),
    uniqueIndex("inbox_one_open_per_run").on(t.runId).where(sql`${t.tier} = 'needs_you' and ${t.state} = 'open' and ${t.runId} is not null`),
  ],
);
