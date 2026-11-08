CREATE TABLE "entry_probe_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"card" jsonb,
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
CREATE TABLE "entry_probe_cards_extras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"card" jsonb
);
--> statement-breakpoint
CREATE TABLE "entry_probe_cards_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "entry_probe_cards_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"card" jsonb
);
--> statement-breakpoint
CREATE TABLE "entry_probe_cards_versions_extras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"card" jsonb
);
--> statement-breakpoint
CREATE TABLE "entry_probe_cards_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
ALTER TABLE "entry_probe_cards" ADD CONSTRAINT "entry_probe_cards_latest_version_id_entry_probe_cards_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."entry_probe_cards_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards" ADD CONSTRAINT "entry_probe_cards_published_version_id_entry_probe_cards_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."entry_probe_cards_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards" ADD CONSTRAINT "entry_probe_cards_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards" ADD CONSTRAINT "entry_probe_cards_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards_extras" ADD CONSTRAINT "entry_probe_cards_extras_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards_locales" ADD CONSTRAINT "entry_probe_cards_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards_versions" ADD CONSTRAINT "entry_probe_cards_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards_versions" ADD CONSTRAINT "entry_probe_cards_versions_parent_id_entry_probe_cards_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards_versions_extras" ADD CONSTRAINT "entry_probe_cards_versions_extras_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_cards_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_cards_versions_locales" ADD CONSTRAINT "entry_probe_cards_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_cards_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_probe_cards_status_idx" ON "entry_probe_cards" USING btree ("status");--> statement-breakpoint
CREATE INDEX "entry_probe_cards_updated_at_idx" ON "entry_probe_cards" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "entry_probe_cards_extras_parent_idx" ON "entry_probe_cards_extras" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_cards_locales_parent_locale_unique" ON "entry_probe_cards_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "entry_probe_cards_versions_parent_idx" ON "entry_probe_cards_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE INDEX "entry_probe_cards_versions_extras_parent_idx" ON "entry_probe_cards_versions_extras" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_cards_versions_locales_parent_locale_unique" ON "entry_probe_cards_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
ALTER TABLE "entry_probe_pages_locales" DROP COLUMN "content";--> statement-breakpoint
ALTER TABLE "entry_probe_pages_versions_locales" DROP COLUMN "content";