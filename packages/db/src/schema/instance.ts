import { boolean, doublePrecision, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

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
  /** Host disk watermarks: at the low one admission and builds stop; at the stop one running Runs go back to the queue. */
  diskLowPct: integer("disk_low_pct").notNull().default(85),
  diskStopPct: integer("disk_stop_pct").notNull().default(95),
  /** The last reading of the disk Docker writes to. */
  diskUsedPct: doublePrecision("disk_used_pct"),
  diskCheckedAt: timestamp("disk_checked_at", { withTimezone: true }),
  /** Retention (operations: retention), all Admin-settable. */
  runEventsDays: integer("run_events_days").notNull().default(180),
  logsDays: integer("logs_days").notNull().default(30),
  inboxDoneDays: integer("inbox_done_days").notNull().default(90),
  runVolumeDays: integer("run_volume_days").notNull().default(7),
  backupsKept: integer("backups_kept").notNull().default(7),
});

/** Backups the app made (operations: backup and restore): nightly, or before a migration. */
export const backups = pgTable("backups", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** nightly, pre_migration, manual. */
  kind: text("kind").notNull(),
  /** running, done, failed. */
  state: text("state").notNull().default("running"),
  /** The backup's directory under the mounted backup directory. */
  path: text("path").notNull(),
  sizeBytes: doublePrecision("size_bytes"),
  error: text("error"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});
