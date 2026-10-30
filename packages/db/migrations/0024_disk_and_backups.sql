CREATE TABLE "backups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"path" text NOT NULL,
	"size_bytes" double precision,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "disk_low_pct" integer DEFAULT 85 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "disk_stop_pct" integer DEFAULT 95 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "disk_used_pct" double precision;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "disk_checked_at" timestamp with time zone;