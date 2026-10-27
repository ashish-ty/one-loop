import { boolean, doublePrecision, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** The Instance's one settings row. Columns are added as the slices that own them land. */
export const instanceSettings = pgTable("instance_settings", {
  id: integer("id").primaryKey().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  pauseAll: boolean("pause_all").notNull().default(false),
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
});
