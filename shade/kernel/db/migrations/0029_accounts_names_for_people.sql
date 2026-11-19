-- Names for people (batch AC1, 19 November 2026): users become accounts (account_logins, account_sessions, account_credentials, account_verifications, account_roles), auth_accounts become team_credentials, custom_roles become team_roles, release_items become release_entries, and the user_id columns become account_id (site) or member_id (team). Renames only, so no row is touched; the names of the indexes and constraints follow.
ALTER TABLE "custom_roles" RENAME TO "team_roles";
--> statement-breakpoint
ALTER INDEX "custom_roles_pkey" RENAME TO "team_roles_pkey";
--> statement-breakpoint
ALTER TABLE "consent_receipts" RENAME COLUMN "user_id" TO "account_id";
--> statement-breakpoint
ALTER TABLE "plugin_kv" RENAME COLUMN "user_id" TO "account_id";
--> statement-breakpoint
ALTER TABLE "notification_method_choices" RENAME COLUMN "user_id" TO "account_id";
--> statement-breakpoint
ALTER TABLE "release_items" RENAME TO "release_entries";
--> statement-breakpoint
ALTER INDEX "release_items_pkey" RENAME TO "release_entries_pkey";
--> statement-breakpoint
ALTER TABLE "auth_accounts" RENAME TO "team_credentials";
--> statement-breakpoint
ALTER INDEX "auth_accounts_pkey" RENAME TO "team_credentials_pkey";
--> statement-breakpoint
ALTER TABLE "team_credentials" RENAME COLUMN "account_id" TO "provider_account_id";
--> statement-breakpoint
ALTER TABLE "team_credentials" RENAME COLUMN "user_id" TO "member_id";
--> statement-breakpoint
ALTER TABLE "auth_passkeys" RENAME COLUMN "user_id" TO "member_id";
--> statement-breakpoint
ALTER TABLE "auth_sessions" RENAME COLUMN "user_id" TO "member_id";
--> statement-breakpoint
ALTER TABLE "auth_two_factors" RENAME COLUMN "user_id" TO "member_id";
--> statement-breakpoint
ALTER TABLE "user_accounts" RENAME TO "account_credentials";
--> statement-breakpoint
ALTER INDEX "user_accounts_pkey" RENAME TO "account_credentials_pkey";
--> statement-breakpoint
ALTER TABLE "account_credentials" RENAME COLUMN "account_id" TO "provider_account_id";
--> statement-breakpoint
ALTER TABLE "account_credentials" RENAME COLUMN "user_id" TO "account_id";
--> statement-breakpoint
ALTER TABLE "user_logins" RENAME TO "account_logins";
--> statement-breakpoint
ALTER INDEX "user_logins_pkey" RENAME TO "account_logins_pkey";
--> statement-breakpoint
ALTER TABLE "user_memberships" RENAME TO "account_roles";
--> statement-breakpoint
ALTER INDEX "user_memberships_pkey" RENAME TO "account_roles_pkey";
--> statement-breakpoint
ALTER TABLE "account_roles" RENAME COLUMN "user_id" TO "account_id";
--> statement-breakpoint
ALTER TABLE "account_roles" RENAME COLUMN "given_by_user" TO "given_by_account";
--> statement-breakpoint
ALTER TABLE "user_sessions" RENAME TO "account_sessions";
--> statement-breakpoint
ALTER INDEX "user_sessions_pkey" RENAME TO "account_sessions_pkey";
--> statement-breakpoint
ALTER TABLE "account_sessions" RENAME COLUMN "user_id" TO "account_id";
--> statement-breakpoint
ALTER TABLE "user_verifications" RENAME TO "account_verifications";
--> statement-breakpoint
ALTER INDEX "user_verifications_pkey" RENAME TO "account_verifications_pkey";
--> statement-breakpoint
ALTER TABLE "users" RENAME TO "accounts";
--> statement-breakpoint
ALTER INDEX "users_pkey" RENAME TO "accounts_pkey";
--> statement-breakpoint
ALTER TABLE "team_members" RENAME CONSTRAINT "team_members_custom_role_custom_roles_key_fk" TO "team_members_custom_role_team_roles_key_fk";
--> statement-breakpoint
ALTER INDEX "consent_receipts_user_idx" RENAME TO "consent_receipts_account_idx";
--> statement-breakpoint
ALTER INDEX "plugin_kv_user_id_idx" RENAME TO "plugin_kv_account_id_idx";
--> statement-breakpoint
ALTER TABLE "notification_method_choices" RENAME CONSTRAINT "notification_method_choices_user_id_method_pk" TO "notification_method_choices_account_id_method_pk";
--> statement-breakpoint
ALTER INDEX "release_items_item_idx" RENAME TO "release_entries_item_idx";
--> statement-breakpoint
ALTER INDEX "release_items_entry_idx" RENAME TO "release_entries_entry_idx";
--> statement-breakpoint
ALTER TABLE "release_entries" RENAME CONSTRAINT "release_items_release_id_releases_id_fk" TO "release_entries_release_id_releases_id_fk";
--> statement-breakpoint
ALTER TABLE "release_entries" RENAME CONSTRAINT "release_items_added_by_team_members_id_fk" TO "release_entries_added_by_team_members_id_fk";
--> statement-breakpoint
ALTER INDEX "auth_accounts_user_id_idx" RENAME TO "team_credentials_member_id_idx";
--> statement-breakpoint
ALTER TABLE "team_credentials" RENAME CONSTRAINT "auth_accounts_user_id_team_members_id_fk" TO "team_credentials_member_id_team_members_id_fk";
--> statement-breakpoint
ALTER INDEX "auth_passkeys_user_id_idx" RENAME TO "auth_passkeys_member_id_idx";
--> statement-breakpoint
ALTER TABLE "auth_passkeys" RENAME CONSTRAINT "auth_passkeys_user_id_team_members_id_fk" TO "auth_passkeys_member_id_team_members_id_fk";
--> statement-breakpoint
ALTER INDEX "auth_sessions_user_id_idx" RENAME TO "auth_sessions_member_id_idx";
--> statement-breakpoint
ALTER TABLE "auth_sessions" RENAME CONSTRAINT "auth_sessions_user_id_team_members_id_fk" TO "auth_sessions_member_id_team_members_id_fk";
--> statement-breakpoint
ALTER INDEX "auth_two_factors_user_id_idx" RENAME TO "auth_two_factors_member_id_idx";
--> statement-breakpoint
ALTER TABLE "auth_two_factors" RENAME CONSTRAINT "auth_two_factors_user_id_team_members_id_fk" TO "auth_two_factors_member_id_team_members_id_fk";
--> statement-breakpoint
ALTER INDEX "user_accounts_user_id_idx" RENAME TO "account_credentials_account_id_idx";
--> statement-breakpoint
ALTER TABLE "account_credentials" RENAME CONSTRAINT "user_accounts_user_id_users_id_fk" TO "account_credentials_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "account_logins" RENAME CONSTRAINT "user_logins_id_users_id_fk" TO "account_logins_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "account_logins" RENAME CONSTRAINT "user_logins_email_unique" TO "account_logins_email_unique";
--> statement-breakpoint
ALTER INDEX "user_memberships_role_idx" RENAME TO "account_roles_role_idx";
--> statement-breakpoint
ALTER TABLE "account_roles" RENAME CONSTRAINT "user_memberships_user_id_users_id_fk" TO "account_roles_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "account_roles" RENAME CONSTRAINT "user_memberships_given_by_team_member_team_members_id_fk" TO "account_roles_given_by_team_member_team_members_id_fk";
--> statement-breakpoint
ALTER TABLE "account_roles" RENAME CONSTRAINT "user_memberships_given_by_user_users_id_fk" TO "account_roles_given_by_account_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "account_roles" RENAME CONSTRAINT "user_memberships_user_role_scope_key" TO "account_roles_account_role_scope_key";
--> statement-breakpoint
ALTER TABLE "account_roles" RENAME CONSTRAINT "user_memberships_scope_table_check" TO "account_roles_scope_table_check";
--> statement-breakpoint
ALTER INDEX "user_sessions_user_id_idx" RENAME TO "account_sessions_account_id_idx";
--> statement-breakpoint
ALTER INDEX "user_sessions_expires_at_idx" RENAME TO "account_sessions_expires_at_idx";
--> statement-breakpoint
ALTER TABLE "account_sessions" RENAME CONSTRAINT "user_sessions_user_id_users_id_fk" TO "account_sessions_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "account_sessions" RENAME CONSTRAINT "user_sessions_token_unique" TO "account_sessions_token_unique";
--> statement-breakpoint
ALTER INDEX "user_verifications_identifier_idx" RENAME TO "account_verifications_identifier_idx";
--> statement-breakpoint
ALTER TABLE "accounts" RENAME CONSTRAINT "users_email_unique" TO "accounts_email_unique";
--> statement-breakpoint
ALTER TABLE "contacts" RENAME CONSTRAINT "contacts_account_id_users_id_fk" TO "contacts_account_id_accounts_id_fk";
