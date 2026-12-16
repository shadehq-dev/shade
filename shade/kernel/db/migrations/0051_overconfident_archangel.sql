-- New table `module_revocations` (batch RS6b, 16 December 2026; decision 0019 point 6.1): the applied revocation list, adds only, so a revoked package or release key is refused from the stored list, not just from a fetch.
CREATE TABLE "module_revocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"key_id" text,
	"sequence" integer NOT NULL,
	"arrived_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_revocations_kind_value_unique" UNIQUE("kind","value")
);
