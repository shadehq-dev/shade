-- Plugin health (decision 0010 point 23; plugin platform design §7.1 item 14): each plugin's own health check says
-- how it last ended, `answered`, `timeout` (no answer within 10 seconds) or `failed` (it threw), so the Plugins page
-- can say which in the admin's language. The table has been empty until now; rows written from here on.
ALTER TABLE "plugin_health_checks" ADD COLUMN "outcome" text DEFAULT 'answered' NOT NULL;
