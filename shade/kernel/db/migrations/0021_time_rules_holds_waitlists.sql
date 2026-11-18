-- The business layer's time rules and waitlists (decision 0055 points 7.4 and 7.5, batch E1, 18 November 2026):
-- `time_rules`, a plugin's named opening rules, and `hold_claims`, ordered claims on a plugin's resource.
CREATE TYPE "public"."hold_claim_status" AS ENUM('waiting', 'offered', 'accepted', 'withdrawn', 'lapsed');--> statement-breakpoint
CREATE TABLE "hold_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"resource" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"holder" text,
	"group" text,
	"status" "hold_claim_status" DEFAULT 'waiting' NOT NULL,
	"offer_hold_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "hold_claims_quantity_check" CHECK ("hold_claims"."quantity" > 0),
	CONSTRAINT "hold_claims_range_check" CHECK (("hold_claims"."starts_at" is null) = ("hold_claims"."ends_at" is null) and ("hold_claims"."starts_at" is null or "hold_claims"."starts_at" < "hold_claims"."ends_at"))
);
--> statement-breakpoint
CREATE TABLE "time_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"key" text NOT NULL,
	"rules" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hold_claims" ADD CONSTRAINT "hold_claims_offer_hold_id_holds_id_fk" FOREIGN KEY ("offer_hold_id") REFERENCES "public"."holds"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hold_claims_line_idx" ON "hold_claims" USING btree ("owner","resource","status","created_at");--> statement-breakpoint
CREATE INDEX "hold_claims_group_idx" ON "hold_claims" USING btree ("owner","group");--> statement-breakpoint
CREATE UNIQUE INDEX "time_rules_owner_key_idx" ON "time_rules" USING btree ("owner","key");