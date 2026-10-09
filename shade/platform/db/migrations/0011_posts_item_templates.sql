CREATE TABLE "posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"slug" text,
	"date" date,
	"excerpt" text,
	"image_id" uuid,
	"body" jsonb,
	"seo_title" text,
	"seo_description" text,
	"seo_noindex" boolean DEFAULT false NOT NULL,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "posts_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "posts_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb,
	"seo_title" text,
	"seo_description" text
);
--> statement-breakpoint
CREATE TABLE "posts_versions" (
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
	"body" jsonb,
	"seo_title" text,
	"seo_description" text,
	"seo_noindex" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "posts_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"slug" text,
	"excerpt" text,
	"body" jsonb,
	"seo_title" text,
	"seo_description" text
);
--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "template_for" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "item_path" text;--> statement-breakpoint
ALTER TABLE "pages_locales" ADD COLUMN "item_path" text;--> statement-breakpoint
ALTER TABLE "pages_versions" ADD COLUMN "template_for" text;--> statement-breakpoint
ALTER TABLE "pages_versions" ADD COLUMN "item_path" text;--> statement-breakpoint
ALTER TABLE "pages_versions_locales" ADD COLUMN "item_path" text;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_latest_version_id_posts_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_published_version_id_posts_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."posts_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts_locales" ADD CONSTRAINT "posts_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts_versions" ADD CONSTRAINT "posts_versions_version_author_id_users_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts_versions" ADD CONSTRAINT "posts_versions_parent_id_posts_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts_versions" ADD CONSTRAINT "posts_versions_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts_versions_locales" ADD CONSTRAINT "posts_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."posts_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "posts_title_idx" ON "posts" USING btree ("title");--> statement-breakpoint
CREATE INDEX "posts_date_idx" ON "posts" USING btree ("date");--> statement-breakpoint
CREATE INDEX "posts_status_idx" ON "posts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "posts_updated_at_idx" ON "posts" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "posts_locales_parent_locale_unique" ON "posts_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "posts_locales_locale_slug_unique" ON "posts_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE INDEX "posts_versions_parent_idx" ON "posts_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "posts_versions_locales_parent_locale_unique" ON "posts_versions_locales" USING btree ("parent_id","locale");