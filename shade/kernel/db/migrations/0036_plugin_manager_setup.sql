-- The first-run plugin step from the operator's plugin catalogue: one row once an admin went through it or skipped it,
-- so it doesn't ask again (decision 0007 point 10, batch RL1, 24 November 2026).
CREATE TABLE "plugin_setup" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"finished_by" uuid,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_setup_singleton" CHECK ("plugin_setup"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "plugin_setup" ADD CONSTRAINT "plugin_setup_finished_by_team_members_id_fk" FOREIGN KEY ("finished_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;