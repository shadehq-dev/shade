-- Visitors' groups (decision 0070, platform plan step 9): which visitor is in which plugin's visitor group
-- (`<plugin>:<group>`), for which scope (a row of the plugin's scope table, and that table's name, so a membership
-- given for another table, or before the group had a scope, gives nothing), and who gave it. Core's own table: plugins
-- give groups only through the SDK's `assignVisitorGroup`, admins on the visitor's screen. Goes with the account.
CREATE TABLE "visitor_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visitor_id" uuid NOT NULL,
	"group_name" text NOT NULL,
	"scope" text,
	"scope_table" text,
	"given_by_user" uuid,
	"given_by_visitor" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visitor_memberships_visitor_group_scope_key" UNIQUE NULLS NOT DISTINCT("visitor_id","group_name","scope_table","scope"),
	CONSTRAINT "visitor_memberships_scope_table_check" CHECK (("visitor_memberships"."scope" is null) = ("visitor_memberships"."scope_table" is null))
);
--> statement-breakpoint
ALTER TABLE "visitor_memberships" ADD CONSTRAINT "visitor_memberships_visitor_id_visitors_id_fk" FOREIGN KEY ("visitor_id") REFERENCES "public"."visitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitor_memberships" ADD CONSTRAINT "visitor_memberships_given_by_user_users_id_fk" FOREIGN KEY ("given_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitor_memberships" ADD CONSTRAINT "visitor_memberships_given_by_visitor_visitors_id_fk" FOREIGN KEY ("given_by_visitor") REFERENCES "public"."visitors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visitor_memberships_group_name_idx" ON "visitor_memberships" USING btree ("group_name");