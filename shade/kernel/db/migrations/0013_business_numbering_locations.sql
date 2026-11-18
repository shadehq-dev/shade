-- The business layer's numbering and locations (decision 0055 points 7.7 and 7.3, batch EB2, 18 November 2026):
-- `number_series` keeps the last number of each plugin's series per year (gap-free, taken in the caller's
-- transaction); `locations` the places of the business with their addresses, at most one of them the main one.
CREATE TABLE "locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"postal_code" text NOT NULL,
	"city" text NOT NULL,
	"region" text,
	"country" text NOT NULL,
	"main" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "locations_country_check" CHECK ("locations"."country" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "number_series" (
	"owner" text NOT NULL,
	"series" text NOT NULL,
	"year" integer NOT NULL,
	"last" integer NOT NULL,
	CONSTRAINT "number_series_owner_series_year_pk" PRIMARY KEY("owner","series","year"),
	CONSTRAINT "number_series_last_check" CHECK ("number_series"."last" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "locations_one_main_idx" ON "locations" USING btree ("main") WHERE "locations"."main";