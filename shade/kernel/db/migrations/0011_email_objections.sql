-- Erased people's objections to list mail (decision 0010 point 31.6, a follow-up to batch C4, 18 November 2026):
-- `email_objections` keeps only a keyed hash of an erased address that had left a list, and when.
CREATE TABLE "email_objections" (
	"address_hash" text PRIMARY KEY NOT NULL,
	"since" timestamp with time zone DEFAULT now() NOT NULL
);
