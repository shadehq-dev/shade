-- Scheduled publish, review requests, releases and translation state leave core for the editorial plugin (decision 0049
-- point 3, batch E4, 19 November 2026): drops their tables; the plugin keeps its own, prefixed `editorial_`.
DROP TABLE "entry_outdated_translations" CASCADE;--> statement-breakpoint
DROP TABLE "release_entries" CASCADE;--> statement-breakpoint
DROP TABLE "releases" CASCADE;--> statement-breakpoint
DROP TABLE "review_requests" CASCADE;--> statement-breakpoint
DROP TABLE "scheduled_publications" CASCADE;
