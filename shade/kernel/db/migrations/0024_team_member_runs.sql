-- Work a team member starts in a trusted plugin and the plugin finishes later as them (decision 0050 point 11,
-- batch E5, 18 November 2026): the run, the plugin and the member; it goes with the member.
CREATE TABLE "team_member_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plugin" text NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_member_runs" ADD CONSTRAINT "team_member_runs_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_member_runs_member_id_idx" ON "team_member_runs" USING btree ("member_id");