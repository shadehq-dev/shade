-- Links point at an entry of any collection with an address, without a foreign key to pages (cleanup step 4).
-- Step 1 of 3: the new columns (`<link>_collection`, `<link>_entry_id`) next to the old `<link>_page_id`, and the
-- link kind checks widened to allow `'entry'` next to `'page'` while both exist. 0003 moves the data; 0004 drops the
-- old columns.
ALTER TABLE "footer_columns_links" DROP CONSTRAINT "footer_columns_links_link_kind_check";--> statement-breakpoint
ALTER TABLE "navigation" DROP CONSTRAINT "navigation_cta_link_kind_check";--> statement-breakpoint
ALTER TABLE "navigation_items" DROP CONSTRAINT "navigation_items_link_kind_check";--> statement-breakpoint
ALTER TABLE "navigation_items_children" DROP CONSTRAINT "navigation_items_children_link_kind_check";--> statement-breakpoint
ALTER TABLE "footer_columns_links" ADD COLUMN "link_collection" text;--> statement-breakpoint
ALTER TABLE "footer_columns_links" ADD COLUMN "link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "footer_versions_columns_links" ADD COLUMN "link_collection" text;--> statement-breakpoint
ALTER TABLE "footer_versions_columns_links" ADD COLUMN "link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "navigation" ADD COLUMN "cta_link_collection" text;--> statement-breakpoint
ALTER TABLE "navigation" ADD COLUMN "cta_link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "navigation_items" ADD COLUMN "link_collection" text;--> statement-breakpoint
ALTER TABLE "navigation_items" ADD COLUMN "link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "navigation_items_children" ADD COLUMN "link_collection" text;--> statement-breakpoint
ALTER TABLE "navigation_items_children" ADD COLUMN "link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "navigation_versions" ADD COLUMN "cta_link_collection" text;--> statement-breakpoint
ALTER TABLE "navigation_versions" ADD COLUMN "cta_link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "navigation_versions_items" ADD COLUMN "link_collection" text;--> statement-breakpoint
ALTER TABLE "navigation_versions_items" ADD COLUMN "link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "navigation_versions_items_children" ADD COLUMN "link_collection" text;--> statement-breakpoint
ALTER TABLE "navigation_versions_items_children" ADD COLUMN "link_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "footer_columns_links" ADD CONSTRAINT "footer_columns_links_link_kind_check" CHECK ("footer_columns_links"."link_kind" in ('page', 'entry', 'url'));--> statement-breakpoint
ALTER TABLE "navigation" ADD CONSTRAINT "navigation_cta_link_kind_check" CHECK ("navigation"."cta_link_kind" in ('page', 'entry', 'url'));--> statement-breakpoint
ALTER TABLE "navigation_items" ADD CONSTRAINT "navigation_items_link_kind_check" CHECK ("navigation_items"."link_kind" in ('page', 'entry', 'url'));--> statement-breakpoint
ALTER TABLE "navigation_items_children" ADD CONSTRAINT "navigation_items_children_link_kind_check" CHECK ("navigation_items_children"."link_kind" in ('page', 'entry', 'url'));