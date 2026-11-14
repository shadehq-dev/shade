-- Maintenance mode (decision 0002 point 16): `maintenance` is one row, whether it is on, the admin's message of at most
-- 200 characters, since when and by whom; every container follows it.
CREATE TABLE "maintenance" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"on" boolean DEFAULT false NOT NULL,
	"message" text,
	"since" timestamp with time zone,
	"by_name" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_singleton" CHECK ("maintenance"."id" = 1),
	CONSTRAINT "maintenance_message_length" CHECK (char_length("maintenance"."message") <= 200)
);
--> statement-breakpoint
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;