DROP TABLE "entry_probe_sections" CASCADE;--> statement-breakpoint
DROP TABLE "entry_probe_sections_locales" CASCADE;--> statement-breakpoint
DROP TABLE "entry_probe_sections_versions" CASCADE;--> statement-breakpoint
DROP TABLE "entry_probe_sections_versions_locales" CASCADE;--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ALTER COLUMN "content" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "entry_probe_pages" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "entry_probe_pages_versions" ALTER COLUMN "content" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "entry_probe_pages_versions" ALTER COLUMN "content" DROP NOT NULL;