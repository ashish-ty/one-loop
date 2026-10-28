import { bigint, boolean, doublePrecision, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { loopVersions, loops } from "./loops.js";
import { members } from "./people.js";
import { snapshots, workspaces } from "./workspaces.js";

export const runStateEnum = pgEnum("run_state", ["queued", "starting", "running", "paused", "done", "failed", "cancelled"]);

/** The sharpened request a Run is raised from. A raised Brief belongs to its Run. */
export const briefs = pgTable("briefs", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id"),
  mapId: uuid("map_id"),
  loopVersionId: uuid("loop_version_id")
    .notNull()
    .references(() => loopVersions.id),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  requestText: text("request_text").notNull(),
  inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull().default({}),
  decisions: jsonb("decisions").$type<string[]>().notNull().default([]),
  sharpness: text("sharpness").notNull().default("sharp"),
  /** pending, waiting for catalog, discarded, raised. */
  state: text("state").notNull().default("pending"),
  ticketIds: jsonb("ticket_ids").$type<string[]>().notNull().default([]),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => members.id),
  runId: uuid("run_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shortId: text("short_id").notNull().unique(),
    title: text("title").notNull(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => members.id),
    loopId: uuid("loop_id")
      .notNull()
      .references(() => loops.id),
    loopVersionId: uuid("loop_version_id")
      .notNull()
      .references(() => loopVersions.id),
    loopVersion: integer("loop_version").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    snapshotId: uuid("snapshot_id").references(() => snapshots.id),
    briefId: uuid("brief_id")
      .notNull()
      .references(() => briefs.id),
    branch: text("branch").notNull(),
    baseBranch: text("base_branch"),
    inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull().default({}),
    state: runStateEnum("state").notNull().default("queued"),
    /** Paused: inbox, environment, pause-all. Failed: setup, proof, stop-rule, error, expired, lost in restore, too old. */
    reason: text("reason"),
    /** Why a Queued Run isn't simply waiting its turn: host disk low, pause-all. */
    waitReason: text("wait_reason"),
    /** FIFO key for the Run queue; reset when a paused Run goes back to the queue. */
    queuedAt: timestamp("queued_at", { withTimezone: true }).notNull().defaultNow(),
    reservedCpus: doublePrecision("reserved_cpus").notNull(),
    reservedMemoryMb: integer("reserved_memory_mb").notNull(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    /** Running time so far, excluding time paused. */
    runningMs: bigint("running_ms", { mode: "number" }).notNull().default(0),
    runningSince: timestamp("running_since", { withTimezone: true }),
    /** Extra allowance granted by Continue or a raised budget, and how often each Stop rule was hit. */
    allowances: jsonb("allowances").$type<Record<string, number>>().notNull().default({}),
    /** Each Harness session's cumulative cost; costUsd is their sum. */
    sessionCosts: jsonb("session_costs").$type<Record<string, number>>().notNull().default({}),
    /** A Stop rule that tripped mid-turn: the turn is being cancelled and the Run will pause for it. */
    pendingStop: jsonb("pending_stop").$type<Record<string, unknown>>(),
    /** Outputs of finished steps, by step id. */
    outputs: jsonb("outputs").$type<Record<string, Record<string, unknown>>>().notNull().default({}),
    /** Where the Run is in its Loop: the flat index of the current step. */
    stepIndex: integer("step_index").notNull().default(0),
    containerId: text("container_id"),
    errorMessage: text("error_message"),
    /** What to do when a paused Run is admitted again: continue a Pass with an answer, act on approvals, and so on. */
    resume: jsonb("resume").$type<Record<string, unknown>>(),
    /** issue_url inputs as fetched at the Run's first start; the Harness never fetches them. */
    issues: jsonb("issues").$type<Record<string, { url: string; title: string; body: string; comments: Array<{ author: string; body: string; createdAt: string }> }>>().notNull().default({}),
    retryOf: uuid("retry_of"),
    handedOffFrom: uuid("handed_off_from"),
    conversationId: uuid("conversation_id"),
    mapId: uuid("map_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    volumesDeletedAt: timestamp("volumes_deleted_at", { withTimezone: true }),
  },
  (t) => [index("runs_state").on(t.state), index("runs_owner").on(t.ownerId), index("runs_workspace").on(t.workspaceId)],
);

/** One go at a step (or repeating run). A step outside a repeating run has Passes too, one per try. */
export const passes = pgTable(
  "passes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    stepId: text("step_id").notNull(),
    /** The repeating run's key, when the step is inside one. */
    repeatKey: text("repeat_key"),
    number: integer("number").notNull(),
    /** running, passed, failed, skipped, cancelled. */
    state: text("state").notNull().default("running"),
    kind: text("kind").notNull().default("step"),
    sessionId: text("session_id"),
    turnId: text("turn_id"),
    /** The Judge running for this Pass: which one, and the checkout's fingerprint before it. */
    judge: jsonb("judge").$type<{ index: number; fingerprint: string }>(),
    feedback: text("feedback"),
    output: jsonb("output").$type<Record<string, unknown>>(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [index("passes_run").on(t.runId)],
);

export const proofResults = pgTable("proof_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  passId: uuid("pass_id")
    .notNull()
    .references(() => passes.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  ok: boolean("ok").notNull(),
  output: text("output").notNull().default(""),
  reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

/** CPU and memory held by a Run, a Snapshot build or a Grilling container. Admission sums the open ones. */
export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerKind: text("owner_kind").notNull(),
    ownerId: text("owner_id").notNull(),
    pool: text("pool").notNull().default("runs"),
    cpus: doublePrecision("cpus").notNull(),
    memoryMb: integer("memory_mb").notNull(),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    releasedAt: timestamp("released_at", { withTimezone: true }),
  },
  (t) => [index("reservations_open").on(t.pool, t.releasedAt)],
);

/** A Harness's request for a Gated action. one-loop performs it only after the step's Proof passes (ADR 0002). */
export const proposals = pgTable(
  "proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    passId: uuid("pass_id")
      .notNull()
      .references(() => passes.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    args: jsonb("args").$type<Record<string, unknown>>().notNull().default({}),
    /** The step's declaration: environment, hand-off target and mapping. */
    declaration: jsonb("declaration").$type<Record<string, unknown>>().notNull().default({}),
    needsYes: boolean("needs_yes").notNull(),
    /** recorded, approved, rejected, performed, dropped, failed. */
    state: text("state").notNull().default("recorded"),
    note: text("note"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    performedAt: timestamp("performed_at", { withTimezone: true }),
  },
  (t) => [index("proposals_run").on(t.runId)],
);

/** The Owner's notes to a Run's Harness, delivered exactly as written at its next turn. */
export const steeringNotes = pgTable(
  "steering_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    interrupt: boolean("interrupt").notNull().default(false),
    sentBy: uuid("sent_by")
      .notNull()
      .references(() => members.id),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    turnId: text("turn_id"),
  },
  (t) => [index("steering_notes_run").on(t.runId)],
);

/** A host port from the configured pool, held by a Run's (or Environment's) named port while its container runs. */
export const portLeases = pgTable("port_leases", {
  port: integer("port").primaryKey(),
  ownerKind: text("owner_kind").notNull(),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  containerPort: integer("container_port").notNull(),
  leasedAt: timestamp("leased_at", { withTimezone: true }).notNull().defaultNow(),
});
