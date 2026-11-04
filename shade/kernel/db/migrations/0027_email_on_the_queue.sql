DROP INDEX "email_log_retry_idx";--> statement-breakpoint
ALTER TABLE "email_log" DROP COLUMN "message";--> statement-breakpoint
ALTER TABLE "email_log" DROP COLUMN "next_attempt_at";