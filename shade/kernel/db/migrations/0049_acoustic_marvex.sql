CREATE TABLE "counters" (
	"owner" text NOT NULL,
	"kind" text NOT NULL,
	"value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counters_owner_kind_pk" PRIMARY KEY("owner","kind")
);
