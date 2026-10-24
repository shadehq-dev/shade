-- The plugin host tables get the glossary's words (naming pull request 5, decision 0004 point 18): an untrusted
-- plugin's package is in `untrusted_plugins` (was `uploaded_plugins`), and whether untrusted plugins are allowed in
-- `untrusted_plugin_settings` (was `plugin_uploads`), with their keys. Nothing else changes: the rows, columns and the
-- foreign keys pointing at them stay; the audit action `plugins.uploads` and the admin API's `/api/plugins/uploads`
-- keep their names.
ALTER TABLE "uploaded_plugins" RENAME TO "untrusted_plugins";--> statement-breakpoint
ALTER TABLE "untrusted_plugins" RENAME CONSTRAINT "uploaded_plugins_pkey" TO "untrusted_plugins_pkey";--> statement-breakpoint
ALTER TABLE "untrusted_plugins" RENAME CONSTRAINT "uploaded_plugins_installed_by_team_members_id_fk" TO "untrusted_plugins_installed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugin_uploads" RENAME TO "untrusted_plugin_settings";--> statement-breakpoint
ALTER TABLE "untrusted_plugin_settings" RENAME CONSTRAINT "plugin_uploads_pkey" TO "untrusted_plugin_settings_pkey";--> statement-breakpoint
ALTER TABLE "untrusted_plugin_settings" RENAME CONSTRAINT "plugin_uploads_updated_by_team_members_id_fk" TO "untrusted_plugin_settings_updated_by_team_members_id_fk";
