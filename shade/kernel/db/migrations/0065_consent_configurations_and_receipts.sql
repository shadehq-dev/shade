-- Proof of consent (decision 0018 point 6; decision 0049, batch B3d): consent_configurations logs each distinct set of
-- categories the site's banner asked about, live from-to; consent_receipts keeps a choice on a banner that asked about a
-- category needing proof (a random id, the configuration, each category and whether allowed, the user's account when
-- signed in), never an IP address or user agent. New and empty.
CREATE TABLE "consent_configurations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hash" text NOT NULL,
	"categories" jsonb NOT NULL,
	"shade_version" text NOT NULL,
	"live_from" timestamp with time zone DEFAULT now() NOT NULL,
	"live_to" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "consent_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"configuration_id" uuid NOT NULL,
	"choices" jsonb NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consent_receipts" ADD CONSTRAINT "consent_receipts_configuration_id_consent_configurations_id_fk" FOREIGN KEY ("configuration_id") REFERENCES "public"."consent_configurations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consent_configurations_live_idx" ON "consent_configurations" USING btree ("live_to");--> statement-breakpoint
CREATE INDEX "consent_receipts_receipt_idx" ON "consent_receipts" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "consent_receipts_user_idx" ON "consent_receipts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "consent_receipts_created_idx" ON "consent_receipts" USING btree ("created_at");