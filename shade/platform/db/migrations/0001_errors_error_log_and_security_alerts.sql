-- The error log and security alerts (decision 0054): error groups with their counts per hour, permission refusals
-- per account and hour, and the alerts raised (with the accounts each is about). New tables only; nothing stored
-- changes.
CREATE TABLE "error_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fingerprint" text NOT NULL,
	"source" text NOT NULL,
	"plugin" text,
	"scope" text,
	"name" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"request_id" text,
	"method" text,
	"path" text,
	"version" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"reopened_at" timestamp with time zone,
	CONSTRAINT "error_log_fingerprint_unique" UNIQUE("fingerprint")
);
--> statement-breakpoint
CREATE TABLE "error_log_hours" (
	"group_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "error_log_hours_group_id_hour_pk" PRIMARY KEY("group_id","hour")
);
--> statement-breakpoint
CREATE TABLE "permission_refusals" (
	"actor_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"last_action" text NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "permission_refusals_actor_id_hour_pk" PRIMARY KEY("actor_id","hour")
);
--> statement-breakpoint
CREATE TABLE "security_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"items" jsonb NOT NULL,
	"actor_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"emailed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "error_log_hours" ADD CONSTRAINT "error_log_hours_group_id_error_log_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."error_log"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "error_log_last_seen_at_idx" ON "error_log" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "error_log_first_seen_at_idx" ON "error_log" USING btree ("first_seen_at");--> statement-breakpoint
CREATE INDEX "error_log_hours_hour_idx" ON "error_log_hours" USING btree ("hour");--> statement-breakpoint
CREATE INDEX "permission_refusals_hour_idx" ON "permission_refusals" USING btree ("hour");--> statement-breakpoint
CREATE INDEX "security_alerts_rule_idx" ON "security_alerts" USING btree ("rule","first_at");--> statement-breakpoint
CREATE INDEX "security_alerts_last_at_idx" ON "security_alerts" USING btree ("last_at");