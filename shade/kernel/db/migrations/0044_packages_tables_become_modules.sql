-- The installed modules' tables and columns say module, not plugin: plugin_* tables are module_*, plugins is modules, untrusted_plugins and untrusted_plugin_settings are untrusted_modules and untrusted_module_settings, every plugin column is module, actor_plugin is actor_module and plugins_from/plugins_to are modules_from/modules_to, with their indexes and constraints. Renamed in place, no rows converted (decision 0004 point 6; 4 December 2026).
ALTER TABLE "plugin_refusals" RENAME TO "module_refusals";--> statement-breakpoint
ALTER TABLE "plugin_files" RENAME TO "module_files";--> statement-breakpoint
ALTER TABLE "plugin_kv" RENAME TO "module_kv";--> statement-breakpoint
ALTER TABLE "plugin_approvals" RENAME TO "module_approvals";--> statement-breakpoint
ALTER TABLE "plugin_package_pending" RENAME TO "module_package_pending";--> statement-breakpoint
ALTER TABLE "plugin_capabilities" RENAME TO "module_capabilities";--> statement-breakpoint
ALTER TABLE "plugin_setup" RENAME TO "module_setup";--> statement-breakpoint
ALTER TABLE "plugin_health_checks" RENAME TO "module_health_checks";--> statement-breakpoint
ALTER TABLE "plugin_backups" RENAME TO "module_backups";--> statement-breakpoint
ALTER TABLE "plugins" RENAME TO "modules";--> statement-breakpoint
ALTER TABLE "plugin_oauth_grants" RENAME TO "module_oauth_grants";--> statement-breakpoint
ALTER TABLE "plugin_oauth_states" RENAME TO "module_oauth_states";--> statement-breakpoint
ALTER TABLE "plugin_outbound_limits" RENAME TO "module_outbound_limits";--> statement-breakpoint
ALTER TABLE "plugin_packages" RENAME TO "module_packages";--> statement-breakpoint
ALTER TABLE "plugin_previous_packages" RENAME TO "module_previous_packages";--> statement-breakpoint
ALTER TABLE "plugin_staged_packages" RENAME TO "module_staged_packages";--> statement-breakpoint
ALTER TABLE "plugin_process_status" RENAME TO "module_process_status";--> statement-breakpoint
ALTER TABLE "untrusted_plugin_settings" RENAME TO "untrusted_module_settings";--> statement-breakpoint
ALTER TABLE "untrusted_plugins" RENAME TO "untrusted_modules";--> statement-breakpoint
ALTER TABLE "team_roles" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "upgrade_history" RENAME COLUMN "plugins_from" TO "modules_from";--> statement-breakpoint
ALTER TABLE "upgrade_history" RENAME COLUMN "plugins_to" TO "modules_to";--> statement-breakpoint
ALTER TABLE "audit_log" RENAME COLUMN "actor_plugin" TO "actor_module";--> statement-breakpoint
ALTER TABLE "channel_deliveries" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "build_hook_deliveries" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "preview_shares" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "error_log" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_refusals" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_files" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_kv" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "notifications" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_capabilities" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_health_checks" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_oauth_grants" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_oauth_states" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_outbound_limits" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_backups" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "module_process_status" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "team_member_runs" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "webhook_deliveries" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "mailing_list_subscriptions" RENAME COLUMN "plugin" TO "module";--> statement-breakpoint
ALTER TABLE "notifications" RENAME CONSTRAINT "notifications_plugin_key_unique" TO "notifications_module_key_unique";--> statement-breakpoint
ALTER TABLE "module_capabilities" RENAME CONSTRAINT "plugin_capabilities_state_check" TO "module_capabilities_state_check";--> statement-breakpoint
ALTER TABLE "module_capabilities" RENAME CONSTRAINT "plugin_capabilities_reason_check" TO "module_capabilities_reason_check";--> statement-breakpoint
ALTER TABLE "module_setup" RENAME CONSTRAINT "plugin_setup_singleton" TO "module_setup_singleton";--> statement-breakpoint
ALTER TABLE "module_outbound_limits" RENAME CONSTRAINT "plugin_outbound_limits_calls_check" TO "module_outbound_limits_calls_check";--> statement-breakpoint
ALTER TABLE "module_process_status" RENAME CONSTRAINT "plugin_process_status_mode_check" TO "module_process_status_mode_check";--> statement-breakpoint
ALTER TABLE "module_process_status" RENAME CONSTRAINT "plugin_process_status_status_check" TO "module_process_status_status_check";--> statement-breakpoint
ALTER TABLE "module_process_status" RENAME CONSTRAINT "plugin_process_status_last_error_check" TO "module_process_status_last_error_check";--> statement-breakpoint
ALTER TABLE "module_process_status" RENAME CONSTRAINT "plugin_process_status_note_check" TO "module_process_status_note_check";--> statement-breakpoint
ALTER TABLE "module_approvals" RENAME CONSTRAINT "plugin_approvals_approved_by_team_members_id_fk" TO "module_approvals_approved_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_package_pending" RENAME CONSTRAINT "plugin_package_pending_uploaded_by_team_members_id_fk" TO "module_package_pending_uploaded_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_capabilities" RENAME CONSTRAINT "plugin_capabilities_agreed_by_team_members_id_fk" TO "module_capabilities_agreed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_setup" RENAME CONSTRAINT "plugin_setup_finished_by_team_members_id_fk" TO "module_setup_finished_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_oauth_grants" RENAME CONSTRAINT "plugin_oauth_grants_connected_by_team_members_id_fk" TO "module_oauth_grants_connected_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_oauth_states" RENAME CONSTRAINT "plugin_oauth_states_team_member_id_team_members_id_fk" TO "module_oauth_states_team_member_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_outbound_limits" RENAME CONSTRAINT "plugin_outbound_limits_updated_by_team_members_id_fk" TO "module_outbound_limits_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_packages" RENAME CONSTRAINT "plugin_packages_approval_id_plugin_approvals_id_fk" TO "module_packages_approval_id_module_approvals_id_fk";--> statement-breakpoint
ALTER TABLE "module_packages" RENAME CONSTRAINT "plugin_packages_installed_by_team_members_id_fk" TO "module_packages_installed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_previous_packages" RENAME CONSTRAINT "plugin_previous_packages_approval_id_plugin_approvals_id_fk" TO "module_previous_packages_approval_id_module_approvals_id_fk";--> statement-breakpoint
ALTER TABLE "module_previous_packages" RENAME CONSTRAINT "plugin_previous_packages_installed_by_team_members_id_fk" TO "module_previous_packages_installed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_staged_packages" RENAME CONSTRAINT "plugin_staged_packages_staged_by_team_members_id_fk" TO "module_staged_packages_staged_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "module_backups" RENAME CONSTRAINT "plugin_backups_created_by_team_members_id_fk" TO "module_backups_created_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "modules" RENAME CONSTRAINT "plugins_updated_by_team_members_id_fk" TO "modules_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "untrusted_module_settings" RENAME CONSTRAINT "untrusted_plugin_settings_updated_by_team_members_id_fk" TO "untrusted_module_settings_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "untrusted_modules" RENAME CONSTRAINT "untrusted_plugins_installed_by_team_members_id_fk" TO "untrusted_modules_installed_by_team_members_id_fk";--> statement-breakpoint
ALTER INDEX "channel_deliveries_plugin_status_idx" RENAME TO "channel_deliveries_module_status_idx";--> statement-breakpoint
ALTER INDEX "build_hook_deliveries_plugin_idx" RENAME TO "build_hook_deliveries_module_idx";--> statement-breakpoint
ALTER INDEX "plugin_refusals_hour_idx" RENAME TO "module_refusals_hour_idx";--> statement-breakpoint
ALTER INDEX "plugin_files_plugin_created_at_idx" RENAME TO "module_files_module_created_at_idx";--> statement-breakpoint
ALTER INDEX "plugin_kv_account_id_idx" RENAME TO "module_kv_account_id_idx";--> statement-breakpoint
ALTER INDEX "plugin_approvals_name_idx" RENAME TO "module_approvals_name_idx";--> statement-breakpoint
ALTER INDEX "plugin_approvals_hash_idx" RENAME TO "module_approvals_hash_idx";--> statement-breakpoint
ALTER INDEX "plugin_oauth_grants_account_idx" RENAME TO "module_oauth_grants_account_idx";--> statement-breakpoint
ALTER INDEX "plugin_oauth_states_expires_at_idx" RENAME TO "module_oauth_states_expires_at_idx";--> statement-breakpoint
ALTER INDEX "plugin_backups_created_at_idx" RENAME TO "module_backups_created_at_idx";--> statement-breakpoint
ALTER INDEX "plugin_process_status_updated_at_idx" RENAME TO "module_process_status_updated_at_idx";--> statement-breakpoint
ALTER INDEX "webhook_deliveries_plugin_status_idx" RENAME TO "webhook_deliveries_module_status_idx";--> statement-breakpoint
ALTER TABLE "module_refusals" RENAME CONSTRAINT "plugin_refusals_plugin_hour_pk" TO "module_refusals_module_hour_pk";--> statement-breakpoint
ALTER TABLE "module_files" RENAME CONSTRAINT "plugin_files_plugin_key_pk" TO "module_files_module_key_pk";--> statement-breakpoint
ALTER TABLE "module_kv" RENAME CONSTRAINT "plugin_kv_plugin_key_pk" TO "module_kv_module_key_pk";--> statement-breakpoint
ALTER TABLE "module_capabilities" RENAME CONSTRAINT "plugin_capabilities_plugin_capability_pk" TO "module_capabilities_module_capability_pk";--> statement-breakpoint
ALTER TABLE "module_process_status" RENAME CONSTRAINT "plugin_process_status_plugin_process_holder_pk" TO "module_process_status_module_process_holder_pk";