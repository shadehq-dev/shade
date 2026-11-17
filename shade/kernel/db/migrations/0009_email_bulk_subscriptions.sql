-- Bulk mail rules (decision 0010 point 31, batch C4, 17 November 2026): `email_bulk_subscriptions` holds who joined a plugin's
-- list, with the proof of consent and the unsubscribe token; `email_log.kind` tells bulk mail from transactional mail.
CREATE TABLE "email_bulk_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plugin" text NOT NULL,
	"list" text NOT NULL,
	"address" text NOT NULL,
	"status" text NOT NULL,
	"consent_text" text NOT NULL,
	"source" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirm_token_hash" text,
	"confirm_expires_at" timestamp with time zone,
	"confirm_sent_at" timestamp with time zone,
	"unsubscribe_token" text NOT NULL,
	"unsubscribed_at" timestamp with time zone,
	"ended_by" text
);
--> statement-breakpoint
ALTER TABLE "email_log" ADD COLUMN "kind" text DEFAULT 'transactional' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "email_bulk_subscriptions_list_address_idx" ON "email_bulk_subscriptions" USING btree ("plugin","list","address");--> statement-breakpoint
CREATE UNIQUE INDEX "email_bulk_subscriptions_unsubscribe_token_idx" ON "email_bulk_subscriptions" USING btree ("unsubscribe_token");--> statement-breakpoint
CREATE INDEX "email_bulk_subscriptions_confirm_token_idx" ON "email_bulk_subscriptions" USING btree ("confirm_token_hash");--> statement-breakpoint
CREATE INDEX "email_bulk_subscriptions_address_idx" ON "email_bulk_subscriptions" USING btree ("address");