CREATE TABLE "module_revocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"key_id" text,
	"sequence" integer NOT NULL,
	"arrived_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_revocations_kind_value_unique" UNIQUE("kind","value")
);
