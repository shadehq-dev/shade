-- Adds the traceparent of the span that asked for a queued job, so the job's span links to it (decision 0033 point 3).
ALTER TABLE "queue_outbox" ADD COLUMN "trace_parent" text;
