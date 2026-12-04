CREATE TABLE "entry_probe_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"body" jsonb DEFAULT '{"version":2,"nodes":[]}'::jsonb NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "entry_probe_sections_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "entry_probe_sections_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"body" jsonb DEFAULT '{"version":2,"nodes":[]}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entry_probe_sections_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
ALTER TABLE "entry_probe_sections" ADD CONSTRAINT "entry_probe_sections_latest_version_id_entry_probe_sections_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."entry_probe_sections_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_sections" ADD CONSTRAINT "entry_probe_sections_published_version_id_entry_probe_sections_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."entry_probe_sections_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_sections" ADD CONSTRAINT "entry_probe_sections_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_sections" ADD CONSTRAINT "entry_probe_sections_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_sections_locales" ADD CONSTRAINT "entry_probe_sections_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_sections_versions" ADD CONSTRAINT "entry_probe_sections_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_sections_versions" ADD CONSTRAINT "entry_probe_sections_versions_parent_id_entry_probe_sections_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_sections_versions_locales" ADD CONSTRAINT "entry_probe_sections_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_sections_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_probe_sections_status_idx" ON "entry_probe_sections" USING btree ("status");--> statement-breakpoint
CREATE INDEX "entry_probe_sections_updated_at_idx" ON "entry_probe_sections" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_sections_locales_parent_locale_unique" ON "entry_probe_sections_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "entry_probe_sections_versions_parent_idx" ON "entry_probe_sections_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_sections_versions_locales_parent_locale_unique" ON "entry_probe_sections_versions_locales" USING btree ("parent_id","locale");