import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { loops } from "./loops.js";
import { members } from "./people.js";
import { workspaces } from "./workspaces.js";

/** One Member's saved Grilling chat (ADR 0015): where it lives, its session and cap, and its transcript. */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id),
    /** raise, loop_builder, workspace_editor, ticket. */
    kind: text("kind").notNull().default("raise"),
    title: text("title").notNull().default("New conversation"),
    pinnedLoopId: uuid("pinned_loop_id").references(() => loops.id),
    workspaceId: uuid("workspace_id").references(() => workspaces.id),
    /** A Workspace editor's draft Repositories, checked out read-only before the Workspace exists. */
    repos: jsonb("repos").$type<Array<{ repositoryId: string; dir: string }>>(),
    mapId: uuid("map_id"),
    harness: text("harness").notNull(),
    model: text("model"),
    /** The Harness's own session, resumed when the container comes back. Null starts a new one. */
    sessionId: text("session_id"),
    containerId: text("container_id"),
    /** idle, starting, thinking. */
    status: text("status").notNull().default("idle"),
    /** The session's spend and turn time, against the Instance's Grilling cap. */
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    sessionCosts: jsonb("session_costs").$type<Record<string, number>>().notNull().default({}),
    turnMs: integer("turn_ms").notNull().default(0),
    turnStartedAt: timestamp("turn_started_at", { withTimezone: true }),
    /** Keep going is allowed once per session; resuming doesn't reset it. */
    extensionUsed: boolean("extension_used").notNull().default(false),
    /** none, capped (Keep going offered), ended (a second cap: Grilling stops, the draft kept). */
    cap: text("cap").notNull().default("none"),
    stage: text("stage").notNull().default("pick"),
    turnSeq: integer("turn_seq").notNull().default(0),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("conversations_member_idx").on(t.memberId, t.lastActivityAt)],
);

export const conversationMessages = pgTable(
  "conversation_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** member, grilling, system. */
    role: text("role").notNull(),
    /** text, question, brief_update, loop_draft, workspace_draft, map_proposal, map_change, cap, error, draft_action (a Draft action's outcome, ADR 0036). */
    kind: text("kind").notNull().default("text"),
    text: text("text").notNull().default(""),
    data: jsonb("data").$type<Record<string, unknown>>(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("conversation_messages_conv_idx").on(t.conversationId, t.at)],
);
