-- The site build's release on each error group's latest sample (error-forwarding plan ER1, 17 November 2026): a site's
-- error report may name the build it came from, so a forwarded error points at the deploy that caused it.
ALTER TABLE "error_log" ADD COLUMN "release" text;