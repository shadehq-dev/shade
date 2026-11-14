-- Purging frontends' HTTP caches (decision 0017 point 11): the purge targets an admin adds, with their sealed token, what
-- waits to be purged and the last purge; and the builder's last report on each core frontend's build.
CREATE TABLE "purge_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"fronts" text NOT NULL,
	"frontend_id" uuid,
	"driver" text NOT NULL,
	"zone_id" text,
	"url" text,
	"token_sealed" text NOT NULL,
	"pending" jsonb,
	"pending_seq" integer DEFAULT 0 NOT NULL,
	"last_purge_at" timestamp with time zone,
	"last_purge_ok" boolean,
	"last_purge_error" text,
	"last_purge_status" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "frontends" ADD COLUMN "last_build_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "frontends" ADD COLUMN "last_build_ok" boolean;--> statement-breakpoint
ALTER TABLE "frontends" ADD COLUMN "last_build_error" text;--> statement-breakpoint
ALTER TABLE "purge_targets" ADD CONSTRAINT "purge_targets_frontend_id_frontends_id_fk" FOREIGN KEY ("frontend_id") REFERENCES "public"."frontends"("id") ON DELETE cascade ON UPDATE no action;