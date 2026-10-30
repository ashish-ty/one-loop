import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { conversations } from "./grilling.js";
import { members } from "./people.js";
import { runs } from "./runs.js";

export interface FogPatch {
  id: string;
  text: string;
  /** The Ticket that cleared it, once one was added for it. */
  clearedBy?: string | null;
}

export interface OutOfScope {
  text: string;
  reason: string;
  ticketId?: string | null;
}

/** A Map (ADR 0006): one-loop's own record of a request too big or unclear for one Run. */
export const maps = pgTable("maps", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  destination: text("destination").notNull(),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => members.id),
  /** The Conversation whose proposal it came from, if any. */
  conversationId: uuid("conversation_id").references(() => conversations.id),
  /** The Conversation Draft Briefs runs in. */
  briefsConversationId: uuid("briefs_conversation_id").references(() => conversations.id),
  /** open, closed. */
  state: text("state").notNull().default("open"),
  /** Not yet specified patches, drawn as fog. */
  fog: jsonb("fog").$type<FogPatch[]>().notNull().default([]),
  outOfScope: jsonb("out_of_scope").$type<OutOfScope[]>().notNull().default([]),
  nextNumber: integer("next_number").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

export interface ChecklistItem {
  text: string;
  done: boolean;
}

/** A Ticket on a Map: Grilling (HITL), Research (a Run) or Task (a checklist). */
export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mapId: uuid("map_id")
      .notNull()
      .references(() => maps.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    question: text("question").notNull(),
    /** grilling, research, task. */
    type: text("type").notNull(),
    /** open, closed, out_of_scope. */
    state: text("state").notNull().default("open"),
    claimedBy: uuid("claimed_by").references(() => members.id),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /** A Grilling Ticket's session. */
    conversationId: uuid("conversation_id").references(() => conversations.id),
    /** A Research Ticket's Run. */
    runId: uuid("run_id").references(() => runs.id),
    checklist: jsonb("checklist").$type<ChecklistItem[]>().notNull().default([]),
    facts: text("facts").notNull().default(""),
    answer: text("answer"),
    gist: text("gist"),
    outOfScopeReason: text("out_of_scope_reason"),
    resolvedBy: uuid("resolved_by").references(() => members.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("tickets_map_number").on(t.mapId, t.number), index("tickets_map_idx").on(t.mapId)],
);

/** Blocking edges: a Ticket waits on its blockers. */
export const ticketBlockers = pgTable(
  "ticket_blockers",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    blockerId: uuid("blocker_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.blockerId] })],
);
