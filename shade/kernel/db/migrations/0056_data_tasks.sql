-- Background data tasks (decision 0002 point 6.1; shade-workspace: plans/kernel-additions-2026-11-14.md, KA11): one row
-- per task core or a trusted plugin registered, with its version, state, cursor and progress, which the worker moves
-- on a batch at a time.
CREATE TABLE "data_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"cursor" jsonb,
	"batches" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"total" integer,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_tasks_state_check" CHECK ("data_tasks"."state" in ('pending', 'running', 'done', 'failed', 'paused')),
	CONSTRAINT "data_tasks_finished_check" CHECK (("data_tasks"."state" in ('done', 'failed')) = ("data_tasks"."finished_at" is not null))
);
