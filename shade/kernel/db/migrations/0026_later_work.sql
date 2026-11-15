-- Later work on one queue (decision 0003 point 8): a job may run later (`run_at`), carries an optional `key` (one
-- waiting job per queue and key) and records how it ended (`finished_at`, `outcome`, `attempts`, the last `error`).
-- Finished jobs are kept without their data for their retention; the relay's index moves to the due jobs.
DROP INDEX "queue_outbox_sent_at_idx";--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "run_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "key" text;--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "attempts" integer;--> statement-breakpoint
ALTER TABLE "queue_outbox" ADD COLUMN "error" text;--> statement-breakpoint
CREATE INDEX "queue_outbox_due_idx" ON "queue_outbox" USING btree ("run_at") WHERE "queue_outbox"."finished_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "queue_outbox_queue_key_idx" ON "queue_outbox" USING btree ("queue","key") WHERE "queue_outbox"."finished_at" is null and "queue_outbox"."key" is not null;--> statement-breakpoint
CREATE INDEX "queue_outbox_finished_at_idx" ON "queue_outbox" USING btree ("finished_at");