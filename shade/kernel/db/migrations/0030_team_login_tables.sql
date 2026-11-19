-- Names for people (batch AC1b): Better Auth's tables for the team are team_logins, team_sessions, team_verifications, team_two_factors and team_passkeys (were auth_users, auth_sessions, auth_verifications, auth_two_factors and auth_passkeys), as the accounts' are account_*. Renames only, so no row is touched; the names of the indexes and constraints follow.
ALTER TABLE "auth_passkeys" RENAME TO "team_passkeys";
--> statement-breakpoint
ALTER INDEX "auth_passkeys_pkey" RENAME TO "team_passkeys_pkey";
--> statement-breakpoint
ALTER TABLE "auth_sessions" RENAME TO "team_sessions";
--> statement-breakpoint
ALTER INDEX "auth_sessions_pkey" RENAME TO "team_sessions_pkey";
--> statement-breakpoint
ALTER TABLE "auth_two_factors" RENAME TO "team_two_factors";
--> statement-breakpoint
ALTER INDEX "auth_two_factors_pkey" RENAME TO "team_two_factors_pkey";
--> statement-breakpoint
ALTER TABLE "auth_users" RENAME TO "team_logins";
--> statement-breakpoint
ALTER INDEX "auth_users_pkey" RENAME TO "team_logins_pkey";
--> statement-breakpoint
ALTER TABLE "auth_verifications" RENAME TO "team_verifications";
--> statement-breakpoint
ALTER INDEX "auth_verifications_pkey" RENAME TO "team_verifications_pkey";
--> statement-breakpoint
ALTER INDEX "auth_passkeys_member_id_idx" RENAME TO "team_passkeys_member_id_idx";
--> statement-breakpoint
ALTER INDEX "auth_passkeys_credential_id_idx" RENAME TO "team_passkeys_credential_id_idx";
--> statement-breakpoint
ALTER TABLE "team_passkeys" RENAME CONSTRAINT "auth_passkeys_member_id_team_members_id_fk" TO "team_passkeys_member_id_team_members_id_fk";
--> statement-breakpoint
ALTER INDEX "auth_sessions_member_id_idx" RENAME TO "team_sessions_member_id_idx";
--> statement-breakpoint
ALTER INDEX "auth_sessions_expires_at_idx" RENAME TO "team_sessions_expires_at_idx";
--> statement-breakpoint
ALTER TABLE "team_sessions" RENAME CONSTRAINT "auth_sessions_member_id_team_members_id_fk" TO "team_sessions_member_id_team_members_id_fk";
--> statement-breakpoint
ALTER TABLE "team_sessions" RENAME CONSTRAINT "auth_sessions_token_unique" TO "team_sessions_token_unique";
--> statement-breakpoint
ALTER INDEX "auth_two_factors_member_id_idx" RENAME TO "team_two_factors_member_id_idx";
--> statement-breakpoint
ALTER INDEX "auth_two_factors_secret_idx" RENAME TO "team_two_factors_secret_idx";
--> statement-breakpoint
ALTER TABLE "team_two_factors" RENAME CONSTRAINT "auth_two_factors_member_id_team_members_id_fk" TO "team_two_factors_member_id_team_members_id_fk";
--> statement-breakpoint
ALTER TABLE "team_logins" RENAME CONSTRAINT "auth_users_id_team_members_id_fk" TO "team_logins_id_team_members_id_fk";
--> statement-breakpoint
ALTER TABLE "team_logins" RENAME CONSTRAINT "auth_users_email_unique" TO "team_logins_email_unique";
--> statement-breakpoint
ALTER INDEX "auth_verifications_identifier_idx" RENAME TO "team_verifications_identifier_idx";
