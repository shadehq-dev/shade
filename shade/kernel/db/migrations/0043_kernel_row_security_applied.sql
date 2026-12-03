-- What the row-security step last wrote, as a hash: a start that would write the same skips it and locks no table (3 December 2026).
CREATE TABLE "row_security_applied" (
	"id" text PRIMARY KEY NOT NULL,
	"hash" text NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
