-- The feature switch is the module switch: `feature_switches` is `module_switches` (2 December 2026).
ALTER TABLE "feature_switches" RENAME TO "module_switches";--> statement-breakpoint
ALTER TABLE "module_switches" DROP CONSTRAINT "feature_switches_updated_by_team_members_id_fk";
--> statement-breakpoint
ALTER TABLE "module_switches" ADD CONSTRAINT "module_switches_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;
