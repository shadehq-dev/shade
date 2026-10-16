-- Analytics became a plugin (decision 0047): its tables move to the plugin's own migrations, which create them again
-- when it is installed; counts kept so far are dropped (no client ran SHADE yet). Its on/off is the plugin switch.
DROP TABLE "analytics_daily" CASCADE;--> statement-breakpoint
DROP TABLE "analytics_referrers" CASCADE;--> statement-breakpoint
DROP TABLE "analytics_seen" CASCADE;--> statement-breakpoint
DROP TABLE "analytics_sites" CASCADE;--> statement-breakpoint
DELETE FROM "service_settings" WHERE "name" = 'analytics';
