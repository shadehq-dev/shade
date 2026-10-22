-- The team and users rename (naming pull requests 6 and 7, decision 0004 point 18; decisions 0006 and 0011), in two
-- steps of one migration: the team leaves the `users` names first, then users (the accounts on the frontends) take
-- them. One migration without a release that keeps both: nothing is live yet (decision 0002 point 6).
-- Stored names move with the code, each by one mapping applied once, so nothing crosses from the team to users:
--   actions and audit actions: `users.*` → `team.*`, then `visitors.groups` → `users.roles` and `visitors.*` → `users.*`
--   (custom roles' actions, the audit log, permission refusals);
--   the audit log's target types: `user` → `team-member`, then `visitor` → `user`; the meta of a role given or taken
--   (`group` → `role`, `assigns` → `canGive`, `by.user` → `by.teamMember`, then `by.visitor` → `by.user`) and of an
--   uninstall (`visitorGroupMemberships` → `userRoleMemberships`);
--   the settings of user accounts (`visitor-accounts` → `user-accounts`), the security alert rule and its switch
--   (`visitor-groups` → `user-roles`), and the retention period of users' sessions (`expired-visitor-sessions` →
--   `expired-user-sessions`).
-- The audit log's summaries stay as they were written. Rows are changed first; the statements that lock a table
-- (`ALTER TABLE`) come last.
UPDATE "custom_roles" SET "actions" = (
  SELECT coalesce(jsonb_agg(CASE
    WHEN "action" LIKE 'users.%' THEN 'team.' || substr("action", 7)
    WHEN "action" = 'visitors.groups' THEN 'users.roles'
    WHEN "action" LIKE 'visitors.%' THEN 'users.' || substr("action", 10)
    ELSE "action" END ORDER BY "position"), '[]'::jsonb)
  FROM jsonb_array_elements_text("custom_roles"."actions") WITH ORDINALITY AS "listed"("action", "position")
) WHERE jsonb_typeof("actions") = 'array';--> statement-breakpoint
UPDATE "audit_log" SET "meta" = ("meta" - 'group' - 'assigns' - 'by') || jsonb_strip_nulls(jsonb_build_object(
  'role', "meta"->'group',
  'canGive', "meta"->'assigns',
  'by', CASE
    WHEN "meta"->'by' ? 'visitor' THEN jsonb_build_object('user', "meta"->'by'->'visitor')
    WHEN "meta"->'by' ? 'user' THEN jsonb_build_object('teamMember', "meta"->'by'->'user')
    ELSE "meta"->'by' END
)) WHERE "action" = 'visitors.groups' AND jsonb_typeof("meta") = 'object';--> statement-breakpoint
UPDATE "audit_log" SET "meta" = ("meta" - 'visitorGroupMemberships') || jsonb_build_object('userRoleMemberships', "meta"->'visitorGroupMemberships')
WHERE "action" = 'plugins.uninstall' AND jsonb_typeof("meta") = 'object' AND "meta" ? 'visitorGroupMemberships';--> statement-breakpoint
UPDATE "audit_log" SET
  "action" = CASE
    WHEN "action" LIKE 'users.%' THEN 'team.' || substr("action", 7)
    WHEN "action" = 'visitors.groups' THEN 'users.roles'
    WHEN "action" LIKE 'visitors.%' THEN 'users.' || substr("action", 10)
    ELSE "action" END,
  "target_type" = CASE "target_type" WHEN 'user' THEN 'team-member' WHEN 'visitor' THEN 'user' ELSE "target_type" END
WHERE "action" LIKE 'users.%' OR "action" LIKE 'visitors.%' OR "target_type" IN ('user', 'visitor');--> statement-breakpoint
UPDATE "permission_refusals" SET "last_action" = CASE
    WHEN "last_action" LIKE 'users.%' THEN 'team.' || substr("last_action", 7)
    WHEN "last_action" = 'visitors.groups' THEN 'users.roles'
    WHEN "last_action" LIKE 'visitors.%' THEN 'users.' || substr("last_action", 10)
    ELSE "last_action" END
WHERE "last_action" LIKE 'users.%' OR "last_action" LIKE 'visitors.%';--> statement-breakpoint
UPDATE "plugin_refusals" SET "last_action" = CASE
    WHEN "last_action" LIKE 'users.%' THEN 'team.' || substr("last_action", 7)
    WHEN "last_action" = 'visitors.groups' THEN 'users.roles'
    WHEN "last_action" LIKE 'visitors.%' THEN 'users.' || substr("last_action", 10)
    ELSE "last_action" END
WHERE "last_action" LIKE 'users.%' OR "last_action" LIKE 'visitors.%';--> statement-breakpoint
UPDATE "security_alerts" SET "rule" = 'user-roles' WHERE "rule" = 'visitor-groups';--> statement-breakpoint
UPDATE "service_settings" SET "name" = 'user-accounts' WHERE "name" = 'visitor-accounts';--> statement-breakpoint
UPDATE "service_settings" SET "settings" = jsonb_set("settings" #- '{rules,visitor-groups}', '{rules,user-roles}', "settings"->'rules'->'visitor-groups')
WHERE "name" = 'alerts' AND jsonb_typeof("settings"->'rules') = 'object' AND "settings"->'rules' ? 'visitor-groups';--> statement-breakpoint
UPDATE "service_settings" SET "settings" = jsonb_set("settings" #- '{days,expired-visitor-sessions}', '{days,expired-user-sessions}', "settings"->'days'->'expired-visitor-sessions')
WHERE "name" = 'retention' AND jsonb_typeof("settings"->'days') = 'object' AND "settings"->'days' ? 'expired-visitor-sessions';--> statement-breakpoint
-- Step 1, the team: `users` becomes `team_members`, with its keys and every foreign key to it.
ALTER TABLE "users" RENAME TO "team_members";--> statement-breakpoint
ALTER TABLE "team_members" RENAME CONSTRAINT "users_pkey" TO "team_members_pkey";--> statement-breakpoint
ALTER TABLE "team_members" RENAME CONSTRAINT "users_email_unique" TO "team_members_email_unique";--> statement-breakpoint
ALTER TABLE "team_members" RENAME CONSTRAINT "users_custom_role_custom_roles_key_fk" TO "team_members_custom_role_custom_roles_key_fk";--> statement-breakpoint
ALTER TABLE "api_tokens" RENAME CONSTRAINT "api_tokens_user_id_users_id_fk" TO "api_tokens_user_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "audit_log" RENAME CONSTRAINT "audit_log_actor_id_users_id_fk" TO "audit_log_actor_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "auth_accounts" RENAME CONSTRAINT "auth_accounts_user_id_users_id_fk" TO "auth_accounts_user_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "auth_passkeys" RENAME CONSTRAINT "auth_passkeys_user_id_users_id_fk" TO "auth_passkeys_user_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "auth_sessions" RENAME CONSTRAINT "auth_sessions_user_id_users_id_fk" TO "auth_sessions_user_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "auth_two_factors" RENAME CONSTRAINT "auth_two_factors_user_id_users_id_fk" TO "auth_two_factors_user_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "forms" RENAME CONSTRAINT "forms_created_by_users_id_fk" TO "forms_created_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "forms" RENAME CONSTRAINT "forms_updated_by_users_id_fk" TO "forms_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "forms_versions" RENAME CONSTRAINT "forms_versions_version_author_id_users_id_fk" TO "forms_versions_version_author_id_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "instance_restarts" RENAME CONSTRAINT "instance_restarts_requested_by_users_id_fk" TO "instance_restarts_requested_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "media" RENAME CONSTRAINT "media_created_by_users_id_fk" TO "media_created_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugin_approvals" RENAME CONSTRAINT "plugin_approvals_approved_by_users_id_fk" TO "plugin_approvals_approved_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugin_backups" RENAME CONSTRAINT "plugin_backups_created_by_users_id_fk" TO "plugin_backups_created_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugin_capabilities" RENAME CONSTRAINT "plugin_capabilities_agreed_by_users_id_fk" TO "plugin_capabilities_agreed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugin_package_pending" RENAME CONSTRAINT "plugin_package_pending_uploaded_by_users_id_fk" TO "plugin_package_pending_uploaded_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugin_packages" RENAME CONSTRAINT "plugin_packages_installed_by_users_id_fk" TO "plugin_packages_installed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugin_uploads" RENAME CONSTRAINT "plugin_uploads_updated_by_users_id_fk" TO "plugin_uploads_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "plugins" RENAME CONSTRAINT "plugins_updated_by_users_id_fk" TO "plugins_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "release_items" RENAME CONSTRAINT "release_items_added_by_users_id_fk" TO "release_items_added_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "releases" RENAME CONSTRAINT "releases_created_by_users_id_fk" TO "releases_created_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "releases" RENAME CONSTRAINT "releases_published_by_users_id_fk" TO "releases_published_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "review_requests" RENAME CONSTRAINT "review_requests_reviewed_by_users_id_fk" TO "review_requests_reviewed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "review_requests" RENAME CONSTRAINT "review_requests_submitted_by_users_id_fk" TO "review_requests_submitted_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "scheduled_publications" RENAME CONSTRAINT "scheduled_publications_created_by_users_id_fk" TO "scheduled_publications_created_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "service_settings" RENAME CONSTRAINT "service_settings_updated_by_users_id_fk" TO "service_settings_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "settings" RENAME CONSTRAINT "settings_updated_by_users_id_fk" TO "settings_updated_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "uploaded_plugins" RENAME CONSTRAINT "uploaded_plugins_installed_by_users_id_fk" TO "uploaded_plugins_installed_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "visitor_memberships" RENAME COLUMN "given_by_user" TO "given_by_team_member";--> statement-breakpoint
ALTER TABLE "visitor_memberships" RENAME CONSTRAINT "visitor_memberships_given_by_user_users_id_fk" TO "user_memberships_given_by_team_member_team_members_id_fk";--> statement-breakpoint
-- Step 2, users: the accounts on the frontends take the `users` names.
ALTER TABLE "visitors" RENAME TO "users";--> statement-breakpoint
ALTER TABLE "users" RENAME CONSTRAINT "visitors_pkey" TO "users_pkey";--> statement-breakpoint
ALTER TABLE "users" RENAME CONSTRAINT "visitors_email_unique" TO "users_email_unique";--> statement-breakpoint
ALTER TABLE "visitor_sessions" RENAME TO "user_sessions";--> statement-breakpoint
ALTER TABLE "user_sessions" RENAME COLUMN "visitor_id" TO "user_id";--> statement-breakpoint
ALTER TABLE "user_sessions" RENAME CONSTRAINT "visitor_sessions_pkey" TO "user_sessions_pkey";--> statement-breakpoint
ALTER TABLE "user_sessions" RENAME CONSTRAINT "visitor_sessions_token_unique" TO "user_sessions_token_unique";--> statement-breakpoint
ALTER TABLE "user_sessions" RENAME CONSTRAINT "visitor_sessions_visitor_id_visitors_id_fk" TO "user_sessions_user_id_users_id_fk";--> statement-breakpoint
ALTER INDEX "visitor_sessions_visitor_id_idx" RENAME TO "user_sessions_user_id_idx";--> statement-breakpoint
ALTER INDEX "visitor_sessions_expires_at_idx" RENAME TO "user_sessions_expires_at_idx";--> statement-breakpoint
ALTER TABLE "visitor_accounts" RENAME TO "user_accounts";--> statement-breakpoint
ALTER TABLE "user_accounts" RENAME COLUMN "visitor_id" TO "user_id";--> statement-breakpoint
ALTER TABLE "user_accounts" RENAME CONSTRAINT "visitor_accounts_pkey" TO "user_accounts_pkey";--> statement-breakpoint
ALTER TABLE "user_accounts" RENAME CONSTRAINT "visitor_accounts_visitor_id_visitors_id_fk" TO "user_accounts_user_id_users_id_fk";--> statement-breakpoint
ALTER INDEX "visitor_accounts_visitor_id_idx" RENAME TO "user_accounts_user_id_idx";--> statement-breakpoint
ALTER TABLE "visitor_verifications" RENAME TO "user_verifications";--> statement-breakpoint
ALTER TABLE "user_verifications" RENAME CONSTRAINT "visitor_verifications_pkey" TO "user_verifications_pkey";--> statement-breakpoint
ALTER INDEX "visitor_verifications_identifier_idx" RENAME TO "user_verifications_identifier_idx";--> statement-breakpoint
ALTER TABLE "visitor_memberships" RENAME TO "user_memberships";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME COLUMN "visitor_id" TO "user_id";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME COLUMN "group_name" TO "role";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME COLUMN "given_by_visitor" TO "given_by_user";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME CONSTRAINT "visitor_memberships_pkey" TO "user_memberships_pkey";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME CONSTRAINT "visitor_memberships_visitor_id_visitors_id_fk" TO "user_memberships_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME CONSTRAINT "visitor_memberships_given_by_visitor_visitors_id_fk" TO "user_memberships_given_by_user_users_id_fk";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME CONSTRAINT "visitor_memberships_visitor_group_scope_key" TO "user_memberships_user_role_scope_key";--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME CONSTRAINT "visitor_memberships_scope_table_check" TO "user_memberships_scope_table_check";--> statement-breakpoint
ALTER INDEX "visitor_memberships_group_name_idx" RENAME TO "user_memberships_role_idx";
