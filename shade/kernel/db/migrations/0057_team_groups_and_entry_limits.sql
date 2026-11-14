-- Team groups and entry limits of custom roles (decision 0006 point 17): groups of team members, the groups each entry
-- belongs to, and per collection whether a role changes every entry, its groups' or only its own. Every role starts
-- unlimited, so nothing changes until an admin sets a limit.
--> statement-breakpoint
--> statement-breakpoint
--> statement-breakpoint
CREATE TABLE "entry_groups" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"group_id" uuid NOT NULL,
	CONSTRAINT "entry_groups_collection_entry_id_group_id_pk" PRIMARY KEY("collection","entry_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "team_group_members" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	CONSTRAINT "team_group_members_group_id_member_id_pk" PRIMARY KEY("group_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "team_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_groups_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "custom_roles" ADD COLUMN "entry_limits" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "entry_groups" ADD CONSTRAINT "entry_groups_group_id_team_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."team_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_group_members" ADD CONSTRAINT "team_group_members_group_id_team_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."team_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_group_members" ADD CONSTRAINT "team_group_members_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_groups_group_id_idx" ON "entry_groups" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "team_group_members_member_id_idx" ON "team_group_members" USING btree ("member_id");