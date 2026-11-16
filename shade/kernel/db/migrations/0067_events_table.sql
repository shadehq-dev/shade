-- One event bus (decision 0051, batch P2b of shade-workspace: plans/core-boundary-batches-2026-11-15.md): the events,
-- each written in the transaction of the change it is about, with its source, subject, who caused it, its parent in a
-- chain of events and its data (at most 64 KB). New and empty.
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"source" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"caused_by" jsonb,
	"parent_id" uuid,
	"depth" smallint DEFAULT 0 NOT NULL,
	"request_id" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "events_at_idx" ON "events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "events_name_at_idx" ON "events" USING btree ("name","at");