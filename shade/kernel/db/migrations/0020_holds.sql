-- The business layer's holds (decision 0055 point 7.5, batch E1b, 18 November 2026): `holds`, N of a plugin's
-- resource until an expiry, or a time range of it, with its holders, group and status.
CREATE TYPE "public"."hold_status" AS ENUM('held', 'confirmed', 'taken', 'released', 'expired');--> statement-breakpoint
CREATE TABLE "holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"resource" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"during" "tstzrange" GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
	"holders" text[] DEFAULT '{}'::text[] NOT NULL,
	"group" text,
	"status" "hold_status" DEFAULT 'held' NOT NULL,
	"expires_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holds_quantity_check" CHECK ("holds"."quantity" > 0),
	CONSTRAINT "holds_range_check" CHECK (("holds"."starts_at" is null) = ("holds"."ends_at" is null) and ("holds"."starts_at" is null or "holds"."starts_at" < "holds"."ends_at")),
	CONSTRAINT "holds_expiry_check" CHECK ("holds"."status" <> 'held' or "holds"."expires_at" is not null)
);
--> statement-breakpoint
CREATE INDEX "holds_resource_idx" ON "holds" USING btree ("owner","resource","status");--> statement-breakpoint
CREATE INDEX "holds_group_idx" ON "holds" USING btree ("owner","group");--> statement-breakpoint
CREATE INDEX "holds_during_idx" ON "holds" USING gist ("during");--> statement-breakpoint
CREATE INDEX "holds_expiring_idx" ON "holds" USING btree ("expires_at") WHERE "holds"."status" = 'held';--> statement-breakpoint
CREATE INDEX "holds_holders_idx" ON "holds" USING gin ("holders");