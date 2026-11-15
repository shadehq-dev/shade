-- Core's queues (decision 0010 point 19): `queue_outbox` holds a job written in the same transaction as the change
-- that asks for it (its queue, its data, when the worker's relay last sent it), so no job is lost when Redis is. Form
-- deliveries to plugins run on the worker from here, retried.
CREATE TABLE "queue_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "queue_outbox_sent_at_idx" ON "queue_outbox" USING btree ("sent_at");