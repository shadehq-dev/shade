-- Long-lived connections of plugin processes (decision 0010 point 28): `plugin_process_status.connections` holds each
-- connection and its state (`[]` by default), shown next to its process on the Plugins page.
ALTER TABLE "plugin_process_status" ADD COLUMN "connections" jsonb DEFAULT '[]'::jsonb NOT NULL;