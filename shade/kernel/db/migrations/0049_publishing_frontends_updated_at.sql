-- When an admin last changed a frontend, which a change sends back to be checked against (the concurrency pass, 13
-- November 2026): a stale form no longer puts back what another admin changed. Existing rows take the time it runs.
ALTER TABLE "frontends" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
