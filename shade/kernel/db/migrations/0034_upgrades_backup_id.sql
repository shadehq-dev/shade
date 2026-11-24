-- The upgrade history names the backup taken before an upgrade's migrations, for the Updates card's history (decision
-- 0002 point 6, batch UP1, 24 November 2026).
ALTER TABLE "upgrade_history" ADD COLUMN "backup_id" text;