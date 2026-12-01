-- A team member's own admin theme, as data (`Theme`): null until they save one (decision 0012 point 12, 1 December 2026).
ALTER TABLE "team_members" ADD COLUMN "appearance" jsonb;
