CREATE TYPE "public"."secret_scope" AS ENUM('harness_credential', 'setup_secret', 'run_secret', 'environment_secret', 'system');--> statement-breakpoint
CREATE TABLE "secrets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "secret_scope" NOT NULL,
	"owner_id" uuid,
	"name" text NOT NULL,
	"value_enc" text NOT NULL,
	"last4" text NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "secrets_scope_owner_name" UNIQUE NULLS NOT DISTINCT("scope","owner_id","name")
);
--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "default_harness" text DEFAULT 'claude-code' NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "default_model" text DEFAULT 'claude-sonnet-5-5' NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "grilling_harness" text DEFAULT 'claude-code' NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "grilling_model" text DEFAULT 'claude-sonnet-5-5' NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "grilling_cost_cap_usd" double precision DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "grilling_time_cap_minutes" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "web_tools_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "secrets" ADD CONSTRAINT "secrets_updated_by_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;