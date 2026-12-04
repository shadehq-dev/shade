-- Stored names, the rest of 0044 (decision 0019 point 8, 4 December 2026): the upgrade history's `migrations` default says `modules`, not `plugins`; the narrow views are `*_for_packages`, so the old `*_for_plugins` ones, made by the row-security step at an earlier start, are dropped (the step makes the new ones, with their grants, at the next start).
ALTER TABLE "upgrade_history" ALTER COLUMN "migrations" SET DEFAULT '{"core":[],"modules":{}}'::jsonb;--> statement-breakpoint
DROP VIEW IF EXISTS "accounts_for_plugins";--> statement-breakpoint
DROP VIEW IF EXISTS "organisation_members_for_plugins";--> statement-breakpoint
DROP VIEW IF EXISTS "entry_trash_for_plugins";
