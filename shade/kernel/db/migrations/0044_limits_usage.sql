CREATE TABLE "limit_usage" (
	"limit" text NOT NULL,
	"period" text DEFAULT '' NOT NULL,
	"used" bigint NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"alerted" text,
	CONSTRAINT "limit_usage_limit_period_pk" PRIMARY KEY("limit","period")
);
