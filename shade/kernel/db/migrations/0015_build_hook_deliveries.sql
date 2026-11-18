-- One delivery log of every build hook (decision 0017, batch ES5, 18 November 2026): a frontend's or a plugin's call per
-- row, on the kernel's delivery state machine. The frontends' last call moves into it, and the website plugin's own
-- builds table goes (its migration). No live data before 0.1.0: the columns go, nothing is converted.
CREATE TABLE "build_hook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"frontend_id" uuid,
	"plugin" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"reasons" jsonb NOT NULL,
	"response_status" integer,
	"error" text,
	"requested_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"build_status" text,
	"build_error" text,
	"built_at" timestamp with time zone,
	CONSTRAINT "build_hook_deliveries_one_owner" CHECK (("build_hook_deliveries"."frontend_id" is null) <> ("build_hook_deliveries"."plugin" is null))
);
--> statement-breakpoint
ALTER TABLE "build_hook_deliveries" ADD CONSTRAINT "build_hook_deliveries_frontend_id_frontends_id_fk" FOREIGN KEY ("frontend_id") REFERENCES "public"."frontends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "build_hook_deliveries" ADD CONSTRAINT "build_hook_deliveries_requested_by_id_team_members_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "build_hook_deliveries_frontend_idx" ON "build_hook_deliveries" USING btree ("frontend_id","created_at");--> statement-breakpoint
CREATE INDEX "build_hook_deliveries_plugin_idx" ON "build_hook_deliveries" USING btree ("plugin","created_at");--> statement-breakpoint
CREATE INDEX "build_hook_deliveries_status_created_at_idx" ON "build_hook_deliveries" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "frontends" DROP COLUMN "last_rebuild_at";--> statement-breakpoint
ALTER TABLE "frontends" DROP COLUMN "last_rebuild_ok";--> statement-breakpoint
ALTER TABLE "frontends" DROP COLUMN "last_rebuild_error";