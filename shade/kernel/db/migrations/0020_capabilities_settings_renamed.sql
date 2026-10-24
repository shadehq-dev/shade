-- The capability registry (naming pull request 13, decision 0004 point 18): `features/services` became
-- `features/capabilities`, and its table of settings is `capability_settings` (was `service_settings`), with its keys.
-- The rows stay as they are: `email`, `payments`, `user-accounts`, and core's own `alerts` and `retention`.
ALTER TABLE "service_settings" RENAME TO "capability_settings";--> statement-breakpoint
ALTER TABLE "capability_settings" RENAME CONSTRAINT "service_settings_pkey" TO "capability_settings_pkey";--> statement-breakpoint
ALTER TABLE "capability_settings" RENAME CONSTRAINT "service_settings_updated_by_team_members_id_fk" TO "capability_settings_updated_by_team_members_id_fk";
