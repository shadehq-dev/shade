CREATE TABLE "entry_probe_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"rank" integer,
	"score" numeric(15, 2),
	"price" integer,
	"page_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "entry_probe_notes_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
ALTER TABLE "entry_probe_notes" ADD CONSTRAINT "entry_probe_notes_page_id_entry_probe_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."entry_probe_pages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_notes" ADD CONSTRAINT "entry_probe_notes_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_notes" ADD CONSTRAINT "entry_probe_notes_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_notes_locales" ADD CONSTRAINT "entry_probe_notes_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_probe_notes_updated_at_idx" ON "entry_probe_notes" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_notes_locales_parent_locale_unique" ON "entry_probe_notes_locales" USING btree ("parent_id","locale");--> statement-breakpoint
ALTER TABLE "entry_probe_cards" ADD CONSTRAINT "entry_probe_cards_published_version" CHECK ("entry_probe_cards"."status" <> 'published' or "entry_probe_cards"."published_version_id" is not null);--> statement-breakpoint
ALTER TABLE "entry_probe_menu" ADD CONSTRAINT "entry_probe_menu_published_version" CHECK ("entry_probe_menu"."status" <> 'published' or "entry_probe_menu"."published_version_id" is not null);--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ADD CONSTRAINT "entry_probe_pages_published_version" CHECK ("entry_probe_pages"."status" <> 'published' or "entry_probe_pages"."published_version_id" is not null);--> statement-breakpoint
ALTER TABLE "entry_probe_posts" ADD CONSTRAINT "entry_probe_posts_published_version" CHECK ("entry_probe_posts"."status" <> 'published' or "entry_probe_posts"."published_version_id" is not null);