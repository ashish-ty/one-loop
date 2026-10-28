CREATE TABLE "port_leases" (
	"port" integer PRIMARY KEY NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"container_port" integer NOT NULL,
	"leased_at" timestamp with time zone DEFAULT now() NOT NULL
);
