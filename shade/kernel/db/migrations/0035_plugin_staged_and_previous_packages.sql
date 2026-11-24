-- A plugin's other versions (decision 0002 point 6, batch UP2, 24 November 2026): a package staged for a later SHADE,
-- switched in at its start, and the version an update replaced, kept with its capability states to switch back to.
CREATE TABLE "plugin_previous_packages" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"package" jsonb NOT NULL,
	"signed_by" text,
	"approval_id" uuid,
	"installed_by" uuid,
	"capabilities" jsonb NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_staged_packages" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"package" jsonb NOT NULL,
	"signed_by" text NOT NULL,
	"accepted" jsonb NOT NULL,
	"staged_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plugin_previous_packages" ADD CONSTRAINT "plugin_previous_packages_approval_id_plugin_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."plugin_approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_previous_packages" ADD CONSTRAINT "plugin_previous_packages_installed_by_team_members_id_fk" FOREIGN KEY ("installed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_staged_packages" ADD CONSTRAINT "plugin_staged_packages_staged_by_team_members_id_fk" FOREIGN KEY ("staged_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;