-- The alert rules' switches and the alerts' last check (errors), the retention periods (retention) and the backups'
-- settings (backups) get tables of their own, owned by those parts, instead of rows of the provider registry's
-- provider_settings (decision 0049, batch S4; the core structure review's step 3 item 4). Migration 0063 moves the rows.
CREATE TABLE "backup_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"cron" text NOT NULL,
	"keep_daily" integer NOT NULL,
	"keep_weekly" integer NOT NULL,
	"keep_monthly" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_settings_one_row" CHECK ("backup_settings"."id")
);
--> statement-breakpoint
CREATE TABLE "security_alert_checks" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"checked_at" timestamp with time zone,
	"behind" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "security_alert_checks_one_row" CHECK ("security_alert_checks"."id")
);
--> statement-breakpoint
CREATE TABLE "security_alert_rules" (
	"rule" text PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "retention_periods" (
	"kind" text PRIMARY KEY NOT NULL,
	"days" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_periods_days_positive" CHECK ("retention_periods"."days" >= 1)
);
--> statement-breakpoint
ALTER TABLE "backup_settings" ADD CONSTRAINT "backup_settings_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alert_rules" ADD CONSTRAINT "security_alert_rules_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_periods" ADD CONSTRAINT "retention_periods_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;