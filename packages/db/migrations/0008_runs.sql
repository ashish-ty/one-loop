CREATE TYPE "public"."run_state" AS ENUM('queued', 'starting', 'running', 'paused', 'done', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid,
	"map_id" uuid,
	"loop_version_id" uuid NOT NULL,
	"workspace_id" uuid,
	"request_text" text NOT NULL,
	"inputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"decisions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sharpness" text DEFAULT 'sharp' NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"ticket_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "passes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text NOT NULL,
	"repeat_key" text,
	"number" integer NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"kind" text DEFAULT 'step' NOT NULL,
	"session_id" text,
	"turn_id" text,
	"feedback" text,
	"output" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "proof_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pass_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean NOT NULL,
	"output" text DEFAULT '' NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"pool" text DEFAULT 'runs' NOT NULL,
	"cpus" double precision NOT NULL,
	"memory_mb" integer NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"short_id" text NOT NULL,
	"title" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"loop_id" uuid NOT NULL,
	"loop_version_id" uuid NOT NULL,
	"loop_version" integer NOT NULL,
	"workspace_id" uuid NOT NULL,
	"snapshot_id" uuid,
	"brief_id" uuid NOT NULL,
	"branch" text NOT NULL,
	"base_branch" text,
	"inputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" "run_state" DEFAULT 'queued' NOT NULL,
	"reason" text,
	"wait_reason" text,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reserved_cpus" double precision NOT NULL,
	"reserved_memory_mb" integer NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"running_ms" bigint DEFAULT 0 NOT NULL,
	"running_since" timestamp with time zone,
	"allowances" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"outputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"step_index" integer DEFAULT 0 NOT NULL,
	"container_id" text,
	"error_message" text,
	"retry_of" uuid,
	"handed_off_from" uuid,
	"conversation_id" uuid,
	"map_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"volumes_deleted_at" timestamp with time zone,
	CONSTRAINT "runs_short_id_unique" UNIQUE("short_id")
);
--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "grilling_cpus" double precision DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "grilling_memory_mb" integer DEFAULT 4096 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "max_concurrent_runs" integer;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "backfill_wait_minutes" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "gvisor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "default_max_running_minutes" integer DEFAULT 240 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "inbox_expiry_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "snapshots" ADD COLUMN "admitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_loop_version_id_loop_versions_id_fk" FOREIGN KEY ("loop_version_id") REFERENCES "public"."loop_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passes" ADD CONSTRAINT "passes_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_results" ADD CONSTRAINT "proof_results_pass_id_passes_id_fk" FOREIGN KEY ("pass_id") REFERENCES "public"."passes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_owner_id_members_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_loop_id_loops_id_fk" FOREIGN KEY ("loop_id") REFERENCES "public"."loops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_loop_version_id_loop_versions_id_fk" FOREIGN KEY ("loop_version_id") REFERENCES "public"."loop_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_snapshot_id_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_brief_id_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."briefs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "passes_run" ON "passes" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "reservations_open" ON "reservations" USING btree ("pool","released_at");--> statement-breakpoint
CREATE INDEX "runs_state" ON "runs" USING btree ("state");--> statement-breakpoint
CREATE INDEX "runs_owner" ON "runs" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "runs_workspace" ON "runs" USING btree ("workspace_id");