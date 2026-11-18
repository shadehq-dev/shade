-- The mailing lists keyed to contacts (decision 0055 points 7.1 and 7.12, batch EB1, 18 November 2026): the bulk mail
-- lists leave email for the business layer, one subscription per plugin, list and contact instead of an address. No
-- live data before 0.1.0: the old table goes and the new one is made.
DROP TABLE "email_bulk_subscriptions" CASCADE;
--> statement-breakpoint
CREATE TABLE "mailing_list_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plugin" text NOT NULL,
	"list" text NOT NULL,
	"contact_id" uuid NOT NULL,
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
ALTER TABLE "mailing_list_subscriptions" ADD CONSTRAINT "mailing_list_subscriptions_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mailing_list_subscriptions_list_contact_idx" ON "mailing_list_subscriptions" USING btree ("plugin","list","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mailing_list_subscriptions_unsubscribe_token_idx" ON "mailing_list_subscriptions" USING btree ("unsubscribe_token");--> statement-breakpoint
CREATE INDEX "mailing_list_subscriptions_confirm_token_idx" ON "mailing_list_subscriptions" USING btree ("confirm_token_hash");--> statement-breakpoint
CREATE INDEX "mailing_list_subscriptions_contact_idx" ON "mailing_list_subscriptions" USING btree ("contact_id");