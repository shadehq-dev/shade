-- Email on the queue (decision 0003 point 8): a failed send is retried as a job of `email.send`, so the email log drops
-- the message, its next attempt and the retry index, and keeps only what was sent and how it went.
DROP INDEX "email_log_retry_idx";--> statement-breakpoint
ALTER TABLE "email_log" DROP COLUMN "message";--> statement-breakpoint
ALTER TABLE "email_log" DROP COLUMN "next_attempt_at";