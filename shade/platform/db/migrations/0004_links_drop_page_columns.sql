-- Links point at an entry of any collection with an address, without a foreign key to pages (cleanup step 4).
-- Step 3 of 3: with every page link moved (0003), the `<link>_page_id` columns and their foreign keys to pages go,
-- and the link kind checks come back allowing `'entry'` and `'url'` only.
ALTER TABLE "footer_columns_links" DROP CONSTRAINT "footer_columns_links_link_kind_check";--> statement-breakpoint
ALTER TABLE "navigation" DROP CONSTRAINT "navigation_cta_link_kind_check";--> statement-breakpoint
ALTER TABLE "navigation_items" DROP CONSTRAINT "navigation_items_link_kind_check";--> statement-breakpoint
ALTER TABLE "navigation_items_children" DROP CONSTRAINT "navigation_items_children_link_kind_check";--> statement-breakpoint
ALTER TABLE "footer_columns_links" DROP CONSTRAINT "footer_columns_links_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "footer_versions_columns_links" DROP CONSTRAINT "footer_versions_columns_links_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "navigation" DROP CONSTRAINT "navigation_cta_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "navigation_items" DROP CONSTRAINT "navigation_items_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "navigation_items_children" DROP CONSTRAINT "navigation_items_children_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "navigation_versions" DROP CONSTRAINT "navigation_versions_cta_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "navigation_versions_items" DROP CONSTRAINT "navigation_versions_items_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "navigation_versions_items_children" DROP CONSTRAINT "navigation_versions_items_children_link_page_id_pages_id_fk";
--> statement-breakpoint
ALTER TABLE "footer_columns_links" DROP COLUMN "link_page_id";--> statement-breakpoint
ALTER TABLE "footer_versions_columns_links" DROP COLUMN "link_page_id";--> statement-breakpoint
ALTER TABLE "navigation" DROP COLUMN "cta_link_page_id";--> statement-breakpoint
ALTER TABLE "navigation_items" DROP COLUMN "link_page_id";--> statement-breakpoint
ALTER TABLE "navigation_items_children" DROP COLUMN "link_page_id";--> statement-breakpoint
ALTER TABLE "navigation_versions" DROP COLUMN "cta_link_page_id";--> statement-breakpoint
ALTER TABLE "navigation_versions_items" DROP COLUMN "link_page_id";--> statement-breakpoint
ALTER TABLE "navigation_versions_items_children" DROP COLUMN "link_page_id";--> statement-breakpoint
ALTER TABLE "footer_columns_links" ADD CONSTRAINT "footer_columns_links_link_kind_check" CHECK ("footer_columns_links"."link_kind" in ('entry', 'url'));--> statement-breakpoint
ALTER TABLE "navigation" ADD CONSTRAINT "navigation_cta_link_kind_check" CHECK ("navigation"."cta_link_kind" in ('entry', 'url'));--> statement-breakpoint
ALTER TABLE "navigation_items" ADD CONSTRAINT "navigation_items_link_kind_check" CHECK ("navigation_items"."link_kind" in ('entry', 'url'));--> statement-breakpoint
ALTER TABLE "navigation_items_children" ADD CONSTRAINT "navigation_items_children_link_kind_check" CHECK ("navigation_items_children"."link_kind" in ('entry', 'url'));