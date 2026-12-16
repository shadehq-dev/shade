-- The kernel-owned `counters` table (batch RS5h, 16 December 2026; decision 0004 point 15.6): one row per owner and kind with the count, written in the write's own transaction and reconciled daily by the `counters.reconcile` schedule, so the usage limits read a counter instead of summing every row.
CREATE TABLE "counters" (
	"owner" text NOT NULL,
	"kind" text NOT NULL,
	"value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counters_owner_kind_pk" PRIMARY KEY("owner","kind")
);
