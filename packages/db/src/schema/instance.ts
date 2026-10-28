import { boolean, doublePrecision, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** The Instance's one settings row. Columns are added as the slices that own them land. */
export const instanceSettings = pgTable("instance_settings", {
  id: integer("id").primaryKey().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  pauseAll: boolean("pause_all").notNull().default(false),
  /** When pause-all went on: running turns get 5 minutes from here before they're cancelled. */
  pauseAllSince: timestamp("pause_all_since", { withTimezone: true }),
  note: text("note"),
  defaultHarness: text("default_harness").notNull().default("claude-code"),
  defaultModel: text("default_model").notNull().default("claude-sonnet-5-5"),
  grillingHarness: text("grilling_harness").notNull().default("claude-code"),
  grillingModel: text("grilling_model").notNull().default("claude-sonnet-5-5"),
  grillingCostCapUsd: doublePrecision("grilling_cost_cap_usd").notNull().default(3),
  grillingTimeCapMinutes: integer("grilling_time_cap_minutes").notNull().default(30),
  webToolsEnabled: boolean("web_tools_enabled").notNull().default(true),
  /** Allocatable capacity for Runs; null means the host minus headroom for one-loop. */
  runCpus: doublePrecision("run_cpus"),
  runMemoryMb: integer("run_memory_mb"),
  grillingCpus: doublePrecision("grilling_cpus").notNull().default(2),
  grillingMemoryMb: integer("grilling_memory_mb").notNull().default(4096),
  maxConcurrentRuns: integer("max_concurrent_runs"),
  backfillWaitMinutes: integer("backfill_wait_minutes").notNull().default(10),
  gvisor: boolean("gvisor").notNull().default(false),
  /** Admin default for maxRunningTime when a Loop sets none, in minutes. */
  defaultMaxRunningMinutes: integer("default_max_running_minutes").notNull().default(240),
  inboxExpiryDays: integer("inbox_expiry_days").notNull().default(7),
  /** Conversations: whichever limit is hit first deletes the oldest idle one. */
  conversationsPerMember: integer("conversations_per_member").notNull().default(50),
  conversationIdleDays: integer("conversation_idle_days").notNull().default(90),
});
