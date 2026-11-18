-- Core's calendars go (decision 0055 point 8, batch E1, 18 November 2026): opening rules are time rules, bookings
-- holds, and the rest is the appointments plugin's. A step of its own, so neither step is a rename.
DROP TABLE "calendar_bookings" CASCADE;--> statement-breakpoint
DROP TABLE "calendars" CASCADE;