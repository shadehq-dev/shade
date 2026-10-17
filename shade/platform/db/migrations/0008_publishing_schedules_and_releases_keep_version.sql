-- Schedules and release items keep the version a publish puts live (decisions 0035 and 0038, amended October 2026):
-- edits made after scheduling or adding no longer go live unreviewed. Existing rows keep NULL: the latest version then.
ALTER TABLE "release_items" ADD COLUMN "version_id" text;--> statement-breakpoint
ALTER TABLE "scheduled_publications" ADD COLUMN "version_id" text;