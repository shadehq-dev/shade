CREATE TABLE "footer_columns_links_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "footer_columns_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "footer_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" integer NOT NULL,
	"copyright" text
);
--> statement-breakpoint
CREATE TABLE "footer_versions_columns_links_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "footer_versions_columns_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "footer_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"copyright" text
);
--> statement-breakpoint
CREATE TABLE "navigation_items_children_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "navigation_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "navigation_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" integer NOT NULL,
	"cta_label" text
);
--> statement-breakpoint
CREATE TABLE "navigation_versions_items_children_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "navigation_versions_items_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text
);
--> statement-breakpoint
CREATE TABLE "navigation_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"cta_label" text
);
--> statement-breakpoint
CREATE TABLE "pages_locales" (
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
CREATE TABLE "pages_versions_locales" (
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
ALTER TABLE "footer_columns_links_locales" ADD CONSTRAINT "footer_columns_links_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer_columns_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "footer_columns_locales" ADD CONSTRAINT "footer_columns_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "footer_locales" ADD CONSTRAINT "footer_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "footer_versions_columns_links_locales" ADD CONSTRAINT "footer_versions_columns_links_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer_versions_columns_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "footer_versions_columns_locales" ADD CONSTRAINT "footer_versions_columns_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer_versions_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "footer_versions_locales" ADD CONSTRAINT "footer_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."footer_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "navigation_items_children_locales" ADD CONSTRAINT "navigation_items_children_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation_items_children"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "navigation_items_locales" ADD CONSTRAINT "navigation_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "navigation_locales" ADD CONSTRAINT "navigation_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "navigation_versions_items_children_locales" ADD CONSTRAINT "navigation_versions_items_children_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation_versions_items_children"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "navigation_versions_items_locales" ADD CONSTRAINT "navigation_versions_items_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation_versions_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "navigation_versions_locales" ADD CONSTRAINT "navigation_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."navigation_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages_locales" ADD CONSTRAINT "pages_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages_versions_locales" ADD CONSTRAINT "pages_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pages_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "footer_columns_links_locales_parent_locale_unique" ON "footer_columns_links_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "footer_columns_locales_parent_locale_unique" ON "footer_columns_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "footer_locales_parent_locale_unique" ON "footer_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "footer_versions_columns_links_locales_parent_locale_unique" ON "footer_versions_columns_links_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "footer_versions_columns_locales_parent_locale_unique" ON "footer_versions_columns_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "footer_versions_locales_parent_locale_unique" ON "footer_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "navigation_items_children_locales_parent_locale_unique" ON "navigation_items_children_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "navigation_items_locales_parent_locale_unique" ON "navigation_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "navigation_locales_parent_locale_unique" ON "navigation_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "navigation_versions_items_children_locales_parent_locale_unique" ON "navigation_versions_items_children_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "navigation_versions_items_locales_parent_locale_unique" ON "navigation_versions_items_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "navigation_versions_locales_parent_locale_unique" ON "navigation_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "pages_locales_parent_locale_unique" ON "pages_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "pages_locales_locale_slug_unique" ON "pages_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "pages_versions_locales_parent_locale_unique" ON "pages_versions_locales" USING btree ("parent_id","locale");