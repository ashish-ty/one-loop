CREATE TYPE "public"."repository_state" AS ENUM('ok', 'needs_reconnecting');--> statement-breakpoint
CREATE TABLE "repositories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host" "git_host" NOT NULL,
	"external_id" text NOT NULL,
	"full_path" text NOT NULL,
	"default_branch" text NOT NULL,
	"clone_url" text NOT NULL,
	"state" "repository_state" DEFAULT 'ok' NOT NULL,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_connected_by_members_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repositories_host_external" ON "repositories" USING btree ("host","external_id");