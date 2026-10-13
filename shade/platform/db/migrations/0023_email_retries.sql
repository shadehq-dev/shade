ALTER TABLE "email_log" ADD COLUMN "message" jsonb;--> statement-breakpoint
ALTER TABLE "email_log" ADD COLUMN "attempts" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "email_log" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "email_log_retry_idx" ON "email_log" USING btree ("status","next_attempt_at");