ALTER TABLE "instance_settings" ADD COLUMN "run_events_days" integer DEFAULT 180 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "logs_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "inbox_done_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "run_volume_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "backups_kept" integer DEFAULT 7 NOT NULL;