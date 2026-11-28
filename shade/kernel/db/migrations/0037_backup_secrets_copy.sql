-- The owner's confirmation that a copy of APP_SECRET and the backup key is kept apart from the server: one row, holding
-- a hash of both, never either (decision 0004 point 17, 28 November 2026).
CREATE TABLE "backup_secrets_copy" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"fingerprint" text NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_secrets_copy_one_row" CHECK ("backup_secrets_copy"."id")
);
--> statement-breakpoint
ALTER TABLE "backup_secrets_copy" ADD CONSTRAINT "backup_secrets_copy_confirmed_by_team_members_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;