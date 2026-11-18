-- `notifications.channel` gives way to `sent_via` (batch C3, 17 November 2026): a step of its own after 0007,
-- so neither step is a rename.
ALTER TABLE "notifications" DROP COLUMN "channel";