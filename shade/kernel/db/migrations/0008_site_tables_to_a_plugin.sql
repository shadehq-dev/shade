-- The website's tables leave core (decision 0059, platform plan step 7): pages, navigation, footer and posts with
-- their versions and translations, the theme, redirects and the site's deploy log are the website plugin's, created by
-- its own first migration under its own names. Nothing is copied: no instance stores content yet (the reasoning of
-- commerce's own baseline), so there is no rollback and no data step. `public_paths` stays: where entries were last
-- public is the paths part's.
DROP TABLE "footer" CASCADE;--> statement-breakpoint
DROP TABLE "footer_columns" CASCADE;--> statement-breakpoint
DROP TABLE "footer_columns_links" CASCADE;--> statement-breakpoint
DROP TABLE "footer_columns_links_locales" CASCADE;--> statement-breakpoint
DROP TABLE "footer_columns_locales" CASCADE;--> statement-breakpoint
DROP TABLE "footer_locales" CASCADE;--> statement-breakpoint
DROP TABLE "footer_social" CASCADE;--> statement-breakpoint
DROP TABLE "footer_versions" CASCADE;--> statement-breakpoint
DROP TABLE "footer_versions_columns" CASCADE;--> statement-breakpoint
DROP TABLE "footer_versions_columns_links" CASCADE;--> statement-breakpoint
DROP TABLE "footer_versions_columns_links_locales" CASCADE;--> statement-breakpoint
DROP TABLE "footer_versions_columns_locales" CASCADE;--> statement-breakpoint
DROP TABLE "footer_versions_locales" CASCADE;--> statement-breakpoint
DROP TABLE "footer_versions_social" CASCADE;--> statement-breakpoint
DROP TABLE "navigation" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_items" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_items_children" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_items_children_locales" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_items_locales" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_locales" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_versions" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_versions_items" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_versions_items_children" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_versions_items_children_locales" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_versions_items_locales" CASCADE;--> statement-breakpoint
DROP TABLE "navigation_versions_locales" CASCADE;--> statement-breakpoint
DROP TABLE "pages" CASCADE;--> statement-breakpoint
DROP TABLE "pages_locales" CASCADE;--> statement-breakpoint
DROP TABLE "pages_versions" CASCADE;--> statement-breakpoint
DROP TABLE "pages_versions_locales" CASCADE;--> statement-breakpoint
DROP TABLE "posts" CASCADE;--> statement-breakpoint
DROP TABLE "posts_locales" CASCADE;--> statement-breakpoint
DROP TABLE "posts_versions" CASCADE;--> statement-breakpoint
DROP TABLE "posts_versions_locales" CASCADE;--> statement-breakpoint
DROP TABLE "deploys" CASCADE;--> statement-breakpoint
DROP TABLE "redirects" CASCADE;--> statement-breakpoint
DROP TABLE "theme" CASCADE;--> statement-breakpoint
DROP TYPE "public"."deploy_status";