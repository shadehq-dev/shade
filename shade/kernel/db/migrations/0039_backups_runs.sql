-- Adds backup_runs: every backup and restore rehearsal the worker started and how it ended, for the admin and the backups alert (decision 0035).
CREATE TABLE "backup_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"outcome" text DEFAULT 'running' NOT NULL,
	"backup_id" text,
	"bytes" bigint,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"tables" integer,
	CONSTRAINT "backup_runs_kind_check" CHECK ("backup_runs"."kind" in ('backup', 'rehearsal')),
	CONSTRAINT "backup_runs_outcome_check" CHECK ("backup_runs"."outcome" in ('running', 'ok', 'failed')),
	CONSTRAINT "backup_runs_finished_check" CHECK (("backup_runs"."outcome" = 'running') = ("backup_runs"."finished_at" is null))
);
--> statement-breakpoint
CREATE INDEX "backup_runs_kind_started_idx" ON "backup_runs" USING btree ("kind","started_at");