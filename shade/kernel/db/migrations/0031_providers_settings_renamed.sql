-- Providers (naming pull request 14, decision 0004 point 18): the registry of what SHADE's own parts set up behind a
-- capability (email, payments, user accounts) is `features/providers`, and its table of settings is `provider_settings`
-- (was `capability_settings`), with its keys. The rows stay. A change of those settings was audited as `settings.update`
-- with the target type `service` (the registry's first name); it takes `provider`. The client services' own entries
-- (`services.*`, decision 0024) and the site settings' (`settings.update` on `settings`) are not touched.
ALTER TABLE "capability_settings" RENAME TO "provider_settings";--> statement-breakpoint
ALTER TABLE "provider_settings" RENAME CONSTRAINT "capability_settings_pkey" TO "provider_settings_pkey";--> statement-breakpoint
ALTER TABLE "provider_settings" RENAME CONSTRAINT "capability_settings_updated_by_team_members_id_fk" TO "provider_settings_updated_by_team_members_id_fk";--> statement-breakpoint
UPDATE "audit_log" SET "target_type" = 'provider' WHERE "action" = 'settings.update' AND "target_type" = 'service';
