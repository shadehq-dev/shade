-- Bounces and complaints for SHADE's email (decision 0010 point 29): `email_suppressions` holds one row per address
-- SHADE does not send to (the reason, where it came from, a short code, the soft-bounce count and until when, first
-- and last time), and `email_log.provider_message_id` ties a report to the message it is about.
CREATE TABLE "email_suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"reason" text NOT NULL,
	"source" text NOT NULL,
	"code" text,
	"soft_count" integer DEFAULT 0 NOT NULL,
	"until" timestamp with time zone,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_log" ADD COLUMN "provider_message_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "email_suppressions_address_idx" ON "email_suppressions" USING btree ("address");--> statement-breakpoint
CREATE INDEX "email_suppressions_last_at_idx" ON "email_suppressions" USING btree ("last_at");--> statement-breakpoint
CREATE INDEX "email_log_provider_message_id_idx" ON "email_log" USING btree ("provider_message_id");