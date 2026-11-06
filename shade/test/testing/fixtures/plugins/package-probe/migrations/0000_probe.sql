CREATE TABLE "dev_probe_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dev_probe_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"body" jsonb,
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
CREATE TABLE "dev_probe_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"body" jsonb
);
--> statement-breakpoint
CREATE TABLE "dev_probe_items_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"body" jsonb
);
--> statement-breakpoint
CREATE TABLE "dev_probe_items_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"body" jsonb
);
--> statement-breakpoint
ALTER TABLE "dev_probe_items" ADD CONSTRAINT "dev_probe_items_latest_version_id_dev_probe_items_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."dev_probe_items_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dev_probe_items" ADD CONSTRAINT "dev_probe_items_published_version_id_dev_probe_items_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."dev_probe_items_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dev_probe_items" ADD CONSTRAINT "dev_probe_items_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dev_probe_items" ADD CONSTRAINT "dev_probe_items_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dev_probe_items_locales" ADD CONSTRAINT "dev_probe_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."dev_probe_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dev_probe_items_versions" ADD CONSTRAINT "dev_probe_items_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dev_probe_items_versions" ADD CONSTRAINT "dev_probe_items_versions_parent_id_dev_probe_items_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."dev_probe_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dev_probe_items_versions_locales" ADD CONSTRAINT "dev_probe_items_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."dev_probe_items_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dev_probe_items_status_idx" ON "dev_probe_items" USING btree ("status");--> statement-breakpoint
CREATE INDEX "dev_probe_items_updated_at_idx" ON "dev_probe_items" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "dev_probe_items_locales_parent_locale_unique" ON "dev_probe_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "dev_probe_items_versions_parent_idx" ON "dev_probe_items_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "dev_probe_items_versions_locales_parent_locale_unique" ON "dev_probe_items_versions_locales" USING btree ("parent_id","locale");