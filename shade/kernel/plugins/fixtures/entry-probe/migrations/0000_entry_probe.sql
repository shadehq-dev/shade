CREATE TABLE "entry_probe_menu" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"note" text,
	"button_kind" text,
	"button_collection" text,
	"button_entry_id" uuid,
	"button_url" text,
	"button_anchor" text,
	"button_new_tab" boolean DEFAULT false NOT NULL,
	"align" text,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "entry_probe_menu_singleton" CHECK ("entry_probe_menu"."id" = 1),
	CONSTRAINT "entry_probe_menu_button_kind_check" CHECK ("entry_probe_menu"."button_kind" in ('entry', 'url')),
	CONSTRAINT "entry_probe_menu_align_check" CHECK ("entry_probe_menu"."align" in ('left', 'right'))
);
--> statement-breakpoint
CREATE TABLE "entry_probe_menu_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" integer NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL,
	CONSTRAINT "entry_probe_menu_items_link_kind_check" CHECK ("entry_probe_menu_items"."link_kind" in ('entry', 'url'))
);
--> statement-breakpoint
CREATE TABLE "entry_probe_menu_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "entry_probe_menu_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" integer NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "entry_probe_menu_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" integer NOT NULL,
	"note" text,
	"button_kind" text,
	"button_collection" text,
	"button_entry_id" uuid,
	"button_url" text,
	"button_anchor" text,
	"button_new_tab" boolean DEFAULT false NOT NULL,
	"align" text
);
--> statement-breakpoint
CREATE TABLE "entry_probe_menu_versions_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"link_kind" text,
	"link_collection" text,
	"link_entry_id" uuid,
	"link_url" text,
	"link_anchor" text,
	"link_new_tab" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entry_probe_menu_versions_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "entry_probe_menu_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "entry_probe_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"seo_image_id" uuid,
	"seo_noindex" boolean DEFAULT false NOT NULL,
	"content" jsonb DEFAULT '{"version":2,"nodes":[]}'::jsonb NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "entry_probe_pages_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "entry_probe_pages_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"content" jsonb
);
--> statement-breakpoint
CREATE TABLE "entry_probe_pages_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"seo_image_id" uuid,
	"seo_noindex" boolean DEFAULT false NOT NULL,
	"content" jsonb DEFAULT '{"version":2,"nodes":[]}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entry_probe_pages_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"seo_title" text,
	"seo_description" text,
	"content" jsonb
);
--> statement-breakpoint
CREATE TABLE "entry_probe_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"excerpt" text,
	"image_id" uuid,
	"body" jsonb,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "entry_probe_posts_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "entry_probe_posts_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb
);
--> statement-breakpoint
CREATE TABLE "entry_probe_posts_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"excerpt" text,
	"image_id" uuid,
	"body" jsonb
);
--> statement-breakpoint
CREATE TABLE "entry_probe_posts_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb
);
--> statement-breakpoint
ALTER TABLE "entry_probe_menu" ADD CONSTRAINT "entry_probe_menu_latest_version_id_entry_probe_menu_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."entry_probe_menu_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu" ADD CONSTRAINT "entry_probe_menu_published_version_id_entry_probe_menu_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."entry_probe_menu_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu" ADD CONSTRAINT "entry_probe_menu_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu" ADD CONSTRAINT "entry_probe_menu_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_items" ADD CONSTRAINT "entry_probe_menu_items_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_menu"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_items_locales" ADD CONSTRAINT "entry_probe_menu_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_menu_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_locales" ADD CONSTRAINT "entry_probe_menu_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_menu"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_versions" ADD CONSTRAINT "entry_probe_menu_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_versions" ADD CONSTRAINT "entry_probe_menu_versions_parent_id_entry_probe_menu_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_menu"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_versions_items" ADD CONSTRAINT "entry_probe_menu_versions_items_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_menu_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_versions_items_locales" ADD CONSTRAINT "entry_probe_menu_versions_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_menu_versions_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_menu_versions_locales" ADD CONSTRAINT "entry_probe_menu_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_menu_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ADD CONSTRAINT "entry_probe_pages_seo_image_id_media_id_fk" FOREIGN KEY ("seo_image_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ADD CONSTRAINT "entry_probe_pages_latest_version_id_entry_probe_pages_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."entry_probe_pages_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ADD CONSTRAINT "entry_probe_pages_published_version_id_entry_probe_pages_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."entry_probe_pages_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ADD CONSTRAINT "entry_probe_pages_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ADD CONSTRAINT "entry_probe_pages_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages_locales" ADD CONSTRAINT "entry_probe_pages_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages_versions" ADD CONSTRAINT "entry_probe_pages_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages_versions" ADD CONSTRAINT "entry_probe_pages_versions_parent_id_entry_probe_pages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages_versions" ADD CONSTRAINT "entry_probe_pages_versions_seo_image_id_media_id_fk" FOREIGN KEY ("seo_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_pages_versions_locales" ADD CONSTRAINT "entry_probe_pages_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_pages_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts" ADD CONSTRAINT "entry_probe_posts_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts" ADD CONSTRAINT "entry_probe_posts_latest_version_id_entry_probe_posts_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."entry_probe_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts" ADD CONSTRAINT "entry_probe_posts_published_version_id_entry_probe_posts_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."entry_probe_posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts" ADD CONSTRAINT "entry_probe_posts_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts" ADD CONSTRAINT "entry_probe_posts_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts_locales" ADD CONSTRAINT "entry_probe_posts_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts_versions" ADD CONSTRAINT "entry_probe_posts_versions_version_author_id_team_members_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts_versions" ADD CONSTRAINT "entry_probe_posts_versions_parent_id_entry_probe_posts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts_versions" ADD CONSTRAINT "entry_probe_posts_versions_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_probe_posts_versions_locales" ADD CONSTRAINT "entry_probe_posts_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."entry_probe_posts_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_probe_menu_items_parent_idx" ON "entry_probe_menu_items" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_menu_items_locales_parent_locale_unique" ON "entry_probe_menu_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_menu_locales_parent_locale_unique" ON "entry_probe_menu_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "entry_probe_menu_versions_parent_idx" ON "entry_probe_menu_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE INDEX "entry_probe_menu_versions_items_parent_idx" ON "entry_probe_menu_versions_items" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_menu_versions_items_locales_parent_locale_unique" ON "entry_probe_menu_versions_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_menu_versions_locales_parent_locale_unique" ON "entry_probe_menu_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "entry_probe_pages_title_idx" ON "entry_probe_pages" USING btree ("title");--> statement-breakpoint
CREATE INDEX "entry_probe_pages_status_idx" ON "entry_probe_pages" USING btree ("status");--> statement-breakpoint
CREATE INDEX "entry_probe_pages_updated_at_idx" ON "entry_probe_pages" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_pages_locales_parent_locale_unique" ON "entry_probe_pages_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_pages_locales_locale_slug_unique" ON "entry_probe_pages_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "entry_probe_pages_versions_parent_idx" ON "entry_probe_pages_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_pages_versions_locales_parent_locale_unique" ON "entry_probe_pages_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_title_idx" ON "entry_probe_posts" USING btree ("title");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_date_idx" ON "entry_probe_posts" USING btree ("date");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_status_idx" ON "entry_probe_posts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_updated_at_idx" ON "entry_probe_posts" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_posts_locales_parent_locale_unique" ON "entry_probe_posts_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_posts_locales_locale_slug_unique" ON "entry_probe_posts_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_versions_parent_idx" ON "entry_probe_posts_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_posts_versions_locales_parent_locale_unique" ON "entry_probe_posts_versions_locales" USING btree ("parent_id","locale");