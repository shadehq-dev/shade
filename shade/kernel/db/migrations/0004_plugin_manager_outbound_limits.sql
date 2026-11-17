-- An admin's tighter limit on a plugin's calls out (decision 0008 point 3, batch C5, 17 November 2026): calls a minute to each
-- host, at most the default of 120; no row means the plugin's own declared limit or the default.
CREATE TABLE "plugin_outbound_limits" (
	"plugin" text PRIMARY KEY NOT NULL,
	"calls_per_minute" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_outbound_limits_calls_check" CHECK ("plugin_outbound_limits"."calls_per_minute" >= 1 AND "plugin_outbound_limits"."calls_per_minute" <= 120)
);
--> statement-breakpoint
ALTER TABLE "plugin_outbound_limits" ADD CONSTRAINT "plugin_outbound_limits_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;