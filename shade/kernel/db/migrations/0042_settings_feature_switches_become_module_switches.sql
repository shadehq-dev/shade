-- The feature switch is the module switch: `feature_switches` is `module_switches` (2 December 2026).
ALTER TABLE "feature_switches" RENAME TO "module_switches";--> statement-breakpoint
ALTER INDEX "feature_switches_pkey" RENAME TO "module_switches_pkey";--> statement-breakpoint
ALTER TABLE "module_switches" RENAME CONSTRAINT "feature_switches_updated_by_team_members_id_fk" TO "module_switches_updated_by_team_members_id_fk";
