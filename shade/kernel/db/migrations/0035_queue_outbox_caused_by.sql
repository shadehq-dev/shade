-- Adds the id of the request that asked for a queued job, so the job runs, logs and fails under it (decision 0033 point 1).
ALTER TABLE "queue_outbox" ADD COLUMN "caused_by" text;
