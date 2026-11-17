-- Plugins' OAuth2 connections (decision 0049 point 9.9, batch C2, 17 November 2026): the accounts a trusted plugin is
-- connected to, their tokens sealed with the vault, and the connections started and not yet finished.
CREATE TABLE "plugin_oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plugin" text NOT NULL,
	"provider" text NOT NULL,
	"account" text NOT NULL,
	"access_token_sealed" text NOT NULL,
	"refresh_token_sealed" text,
	"expires_at" timestamp with time zone,
	"scope" text,
	"refreshing_until" timestamp with time zone,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_error" text,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_oauth_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"plugin" text NOT NULL,
	"provider" text NOT NULL,
	"account" text NOT NULL,
	"verifier_sealed" text NOT NULL,
	"session_hash" text NOT NULL,
	"team_member_id" uuid NOT NULL,
	"return_to" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plugin_oauth_grants" ADD CONSTRAINT "plugin_oauth_grants_connected_by_team_members_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_oauth_states" ADD CONSTRAINT "plugin_oauth_states_team_member_id_team_members_id_fk" FOREIGN KEY ("team_member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plugin_oauth_grants_account_idx" ON "plugin_oauth_grants" USING btree ("plugin","provider","account");--> statement-breakpoint
CREATE INDEX "plugin_oauth_states_expires_at_idx" ON "plugin_oauth_states" USING btree ("expires_at");