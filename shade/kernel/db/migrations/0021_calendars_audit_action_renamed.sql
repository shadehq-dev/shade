-- Calendars (decision 0010 point 8; was scheduling): the part is `features/calendars`, and changing a calendar's
-- opening hours is audited as `calendars.hours.update` (was `scheduling.hours.update`). It is an audit action only,
-- never a permission, so only the audit log holds it. The summaries stay as they were written.
UPDATE "audit_log" SET "action" = 'calendars.hours.update' WHERE "action" = 'scheduling.hours.update';
