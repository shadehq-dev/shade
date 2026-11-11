-- Dashboard layouts (decision 0038): a team member's own layout and the instance default (a row without an owner), the modules as JSON.
CREATE TABLE "dashboard_layouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid,
	"modules" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dashboard_layouts" ADD CONSTRAINT "dashboard_layouts_owner_id_team_members_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dashboard_layouts_owner_idx" ON "dashboard_layouts" USING btree ("owner_id") WHERE "dashboard_layouts"."owner_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "dashboard_layouts_default_idx" ON "dashboard_layouts" USING btree ((1)) WHERE "dashboard_layouts"."owner_id" is null;