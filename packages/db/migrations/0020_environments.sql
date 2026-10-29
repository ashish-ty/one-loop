CREATE TABLE "environment_loops" (
	"environment_id" uuid NOT NULL,
	"loop_id" uuid NOT NULL,
	CONSTRAINT "environment_loops_environment_id_loop_id_pk" PRIMARY KEY("environment_id","loop_id")
);
--> statement-breakpoint
CREATE TABLE "environments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"definition" jsonb NOT NULL,
	"pending_definition" jsonb,
	"state" text DEFAULT 'deploying' NOT NULL,
	"last_log" text DEFAULT '' NOT NULL,
	"last_error" text,
	"deployed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "environments_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "environment_loops" ADD CONSTRAINT "environment_loops_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "public"."environments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environment_loops" ADD CONSTRAINT "environment_loops_loop_id_loops_id_fk" FOREIGN KEY ("loop_id") REFERENCES "public"."loops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "environments" ADD CONSTRAINT "environments_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;