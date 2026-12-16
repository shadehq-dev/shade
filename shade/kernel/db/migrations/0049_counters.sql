-- The counters (RS5h, 16 December 2026; decision 0004 point 15.6 as amended): the kernel-owned `counters` table, one row per owner and kind, kept in the write's own transaction with one upsert, never a `count(*)` on the counted table, filled once by the `core:counters` data migration and reconciled daily by the `counters.reconcile` schedule.
CREATE TABLE "counters" (
	"owner" text NOT NULL,
	"kind" text NOT NULL,
	"value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counters_owner_kind_pk" PRIMARY KEY("owner","kind")
);
