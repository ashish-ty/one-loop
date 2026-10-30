import { boolean, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { loops } from "./loops.js";
import { members } from "./people.js";

export interface EnvironmentDefinition {
  composeRepositoryId: string;
  composePath: string;
  /** The Admin-pinned ref the compose file is read from: never a Run's checkout. */
  composeRef: string;
  /** The Repositories it builds services from, each at a directory and a Baseline ref. */
  repositories: Array<{ repositoryId: string; dir: string; baseline: string }>;
  portCount: number;
  healthCheck: { cmd: string; timeoutSec: number };
  maxHoldMinutes: number;
  needsYes: boolean;
}

/** A shared Environment: a Compose project one-loop runs on the host (ADR 0011). */
export const environments = pgTable("environments", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  definition: jsonb("definition").$type<EnvironmentDefinition>().notNull(),
  /** Edits while it's held apply at the next reset to Baseline. */
  pendingDefinition: jsonb("pending_definition").$type<EnvironmentDefinition>(),
  /** baseline, deploying, leased, being repaired, maintenance, failed. */
  state: text("state").notNull().default("deploying"),
  /** An Admin's maintenance: the queue holds; whoever holds it keeps it. */
  maintenance: boolean("maintenance").notNull().default(false),
  lastLog: text("last_log").notNull().default(""),
  lastError: text("last_error"),
  deployedAt: timestamp("deployed_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => members.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The Catalog Loops that may deploy to an Environment, all their versions. */
export const environmentLoops = pgTable(
  "environment_loops",
  {
    environmentId: uuid("environment_id")
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    loopId: uuid("loop_id")
      .notNull()
      .references(() => loops.id),
  },
  (t) => [primaryKey({ columns: [t.environmentId, t.loopId] })],
);


/** A Run's request to deploy its commits to an Environment, served FIFO by approval time. */
export const deployRequests = pgTable("deploy_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  environmentId: uuid("environment_id")
    .notNull()
    .references(() => environments.id),
  runId: uuid("run_id").notNull(),
  passId: uuid("pass_id").notNull(),
  proposalId: uuid("proposal_id"),
  /** The commit deployed per Repository, null where the Baseline was used. Filled when served. */
  commits: jsonb("commits").$type<Array<{ repositoryId: string; dir: string; commit: string | null }>>().notNull().default([]),
  /** queued, deploying, served, failed, cancelled. */
  state: text("state").notNull().default("queued"),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
  servedAt: timestamp("served_at", { withTimezone: true }),
  error: text("error"),
});

/** A Run's hold on an Environment while its span runs against it. */
export const leases = pgTable("leases", {
  id: uuid("id").primaryKey().defaultRandom(),
  environmentId: uuid("environment_id")
    .notNull()
    .references(() => environments.id),
  runId: uuid("run_id").notNull(),
  requestId: uuid("request_id").notNull(),
  loopVersionId: uuid("loop_version_id").notNull(),
  /** The step ids the span covers: the deploying step, or its repeating run. */
  span: jsonb("span").$type<string[]>().notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  /** The Run's running time when the hold clock started, once it ran again; paused time never counts. */
  holdFromRunningMs: integer("hold_from_running_ms"),
  warnedAt: timestamp("warned_at", { withTimezone: true }),
  /** Repairs pause the hold clock: their time is taken off what the hold has used. */
  repairMs: integer("repair_ms").notNull().default(0),
  repairStartedAt: timestamp("repair_started_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  /** span_end, run_ended, max_hold, failed, force_released. */
  endReason: text("end_reason"),
});

/** The repair log: each lost deploy one-loop found and what it did about it. */
export const envRepairs = pgTable("env_repairs", {
  id: uuid("id").primaryKey().defaultRandom(),
  environmentId: uuid("environment_id")
    .notNull()
    .references(() => environments.id, { onDelete: "cascade" }),
  runId: uuid("run_id"),
  /** repaired, failed, baseline_redeployed. */
  outcome: text("outcome").notNull(),
  detail: text("detail").notNull().default(""),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});
