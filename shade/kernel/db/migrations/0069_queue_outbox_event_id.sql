-- A delivery record per subscriber (decision 0051 point 4, P2b part 2): a job that delivers an event to a durable
-- subscriber names the event (`queue_outbox.event_id`), kept after the job finished, so an event's deliveries can be
-- listed and one resent. Null for every job written before and every other job.
ALTER TABLE "queue_outbox" ADD COLUMN "event_id" uuid;--> statement-breakpoint
CREATE INDEX "queue_outbox_event_id_idx" ON "queue_outbox" USING btree ("event_id") WHERE "queue_outbox"."event_id" is not null;