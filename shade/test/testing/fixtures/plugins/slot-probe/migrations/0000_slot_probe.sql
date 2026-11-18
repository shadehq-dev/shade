CREATE TABLE "slot_probe_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "slot_probe_notes_published_version" CHECK ("slot_probe_notes"."status" <> 'published' or "slot_probe_notes"."published_version_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "slot_probe_notes_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "slot_probe_notes_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "slot_probe_notes_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
ALTER TABLE "slot_probe_notes" ADD CONSTRAINT "slot_probe_notes_latest_version_id_slot_probe_notes_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."slot_probe_notes_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_probe_notes" ADD CONSTRAINT "slot_probe_notes_published_version_id_slot_probe_notes_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."slot_probe_notes_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_probe_notes" ADD CONSTRAINT "slot_probe_notes_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_probe_notes" ADD CONSTRAINT "slot_probe_notes_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_probe_notes_locales" ADD CONSTRAINT "slot_probe_notes_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."slot_probe_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_probe_notes_versions" ADD CONSTRAINT "slot_probe_notes_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_probe_notes_versions" ADD CONSTRAINT "slot_probe_notes_versions_parent_id_slot_probe_notes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."slot_probe_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_probe_notes_versions_locales" ADD CONSTRAINT "slot_probe_notes_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."slot_probe_notes_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "slot_probe_notes_status_idx" ON "slot_probe_notes" USING btree ("status");--> statement-breakpoint
CREATE INDEX "slot_probe_notes_updated_at_idx" ON "slot_probe_notes" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "slot_probe_notes_published_version_unique" ON "slot_probe_notes" USING btree ("published_version_id") WHERE "slot_probe_notes"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "slot_probe_notes_locales_parent_locale_unique" ON "slot_probe_notes_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "slot_probe_notes_versions_parent_idx" ON "slot_probe_notes_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "slot_probe_notes_versions_locales_parent_locale_unique" ON "slot_probe_notes_versions_locales" USING btree ("parent_id","locale");