-- Who wrote an error group's sample: SHADE's own capture points (`server`) or a browser (`browser`): a site's visitors
-- (decision 0054) and plugins' admin parts in editors' browsers (decision 0056). A browser's text is never quoted in
-- an alert or an email. The groups of site errors stored so far came from browsers.
ALTER TABLE "error_log" ADD COLUMN "reported" text DEFAULT 'server' NOT NULL;
--> statement-breakpoint
UPDATE "error_log" SET "reported" = 'browser' WHERE "source" = 'site';
