-- Untrusted plugins' kv moves into every plugin's kv (decision 0010 point 18; plugin platform design §4.9, §7.1 item 8):
-- each row of `uploaded_plugin_data` becomes the same plugin's same key in `plugin_kv`, a plain value of the plugin's
-- own (no user, no counter, never expiring), written when it was. Then the old table goes. One migration, without a
-- release that keeps both: nothing is live yet (decision 0002 point 6, decision 0004 point 18). `plugin_kv` was added
-- empty by migration 0009 and nothing wrote it before this, so no key meets one already there.
INSERT INTO "plugin_kv" ("plugin", "key", "user_id", "value", "counter", "expires_at", "updated_at")
SELECT "plugin", "key", NULL, "value", NULL, NULL, "updated_at" FROM "uploaded_plugin_data"
ON CONFLICT ("plugin", "key") DO NOTHING;--> statement-breakpoint
DROP TABLE "uploaded_plugin_data" CASCADE;
