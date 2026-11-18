-- The business layer's tax (decision 0055 point 7.6, batch EB4, 18 November 2026): `vat_rates`, the business's own VAT
-- rates over the dated defaults (moved from commerce's `commerce_vat_rates`), and `tax_settings`, one row saying
-- whether VAT numbers are checked in VIES (off by default).
CREATE TYPE "public"."vat_kind" AS ENUM('standard', 'reduced');--> statement-breakpoint
CREATE TABLE "tax_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"vies" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "tax_settings_one_row" CHECK ("tax_settings"."id")
);
--> statement-breakpoint
CREATE TABLE "vat_rates" (
	"country" text NOT NULL,
	"kind" "vat_kind" NOT NULL,
	"rate" numeric(4, 1),
	"pending_rate" numeric(4, 1),
	"pending_from" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "vat_rates_country_kind_pk" PRIMARY KEY("country","kind"),
	CONSTRAINT "vat_rates_range_check" CHECK (("vat_rates"."rate" is null or "vat_rates"."rate" between 0 and 30) and ("vat_rates"."pending_rate" is null or "vat_rates"."pending_rate" between 0 and 30)),
	CONSTRAINT "vat_rates_pending_check" CHECK (("vat_rates"."pending_rate" is null) = ("vat_rates"."pending_from" is null))
);
--> statement-breakpoint
ALTER TABLE "tax_settings" ADD CONSTRAINT "tax_settings_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_rates" ADD CONSTRAINT "vat_rates_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;