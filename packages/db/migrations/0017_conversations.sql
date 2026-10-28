CREATE TABLE "conversation_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"kind" text DEFAULT 'text' NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"data" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"kind" text DEFAULT 'raise' NOT NULL,
	"title" text DEFAULT 'New conversation' NOT NULL,
	"pinned_loop_id" uuid,
	"workspace_id" uuid,
	"map_id" uuid,
	"harness" text NOT NULL,
	"model" text,
	"session_id" text,
	"container_id" text,
	"status" text DEFAULT 'idle' NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"session_costs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"turn_ms" integer DEFAULT 0 NOT NULL,
	"turn_started_at" timestamp with time zone,
	"extension_used" boolean DEFAULT false NOT NULL,
	"cap" text DEFAULT 'none' NOT NULL,
	"stage" text DEFAULT 'pick' NOT NULL,
	"turn_seq" integer DEFAULT 0 NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "conversations_per_member" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "conversation_idle_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_pinned_loop_id_loops_id_fk" FOREIGN KEY ("pinned_loop_id") REFERENCES "public"."loops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_messages_conv_idx" ON "conversation_messages" USING btree ("conversation_id","at");--> statement-breakpoint
CREATE INDEX "conversations_member_idx" ON "conversations" USING btree ("member_id","last_activity_at");