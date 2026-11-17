-- The error log's level (decision 0019 point 2, 17 November 2026): `error` or `warning`; every group already
-- logged is an error, as it was.
ALTER TABLE "error_log" ADD COLUMN "level" text DEFAULT 'error' NOT NULL;