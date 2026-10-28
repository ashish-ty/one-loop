ALTER TABLE "runs" ADD COLUMN "session_costs" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "pending_stop" jsonb;