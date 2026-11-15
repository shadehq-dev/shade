-- The upgrade history: one row per start of the migrating container that applied a migration or runs another SHADE
-- or plugin version than the last row (versions before and after, the migrations applied, who ran it and when), so an
-- instance knows what it went through (decision 0002 point 6; decision 0049 point 9.2, batch B1). New and empty.
CREATE TABLE "upgrade_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shade_from" text,
	"shade_to" text NOT NULL,
	"plugins_from" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plugins_to" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"migrations" jsonb DEFAULT '{"core":[],"plugins":{}}'::jsonb NOT NULL,
	"ran_by" text NOT NULL,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "upgrade_history_ran_at_idx" ON "upgrade_history" USING btree ("ran_at");