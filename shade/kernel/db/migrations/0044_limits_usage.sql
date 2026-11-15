-- Usage limits per instance (decision 0002 point 17): `limit_usage` holds, per limit and period, the count the worker
-- took, when, and the last alert's day and level; API requests are counted per hour.
CREATE TABLE "limit_usage" (
	"limit" text NOT NULL,
	"period" text DEFAULT '' NOT NULL,
	"used" bigint NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"alerted" text,
	CONSTRAINT "limit_usage_limit_period_pk" PRIMARY KEY("limit","period")
);
