-- `live` is renamed `realtime` (decision 0049 point 9.1; shade-workspace: plans/core-boundary-batches-2026-11-15.md, A1)
-- where SHADE reads it back: the realtime feature's switch, plugins' capability states, and the stored manifests of
-- untrusted plugins (their `capabilities.live` and each route's `live` topic). Past audit rows keep what they say, and a
-- signed server package's `capabilities.live` is read as `realtime` when it is loaded (its signature covers the file).
UPDATE "feature_switches" SET "name" = 'realtime' WHERE "name" = 'live';
--> statement-breakpoint
UPDATE "plugin_capabilities" SET "capability" = 'realtime' WHERE "capability" = 'live';
--> statement-breakpoint
UPDATE "untrusted_plugins"
SET "manifest" = jsonb_set("manifest", '{capabilities}', (("manifest" -> 'capabilities') - 'live'::text) || jsonb_build_object('realtime', ("manifest" -> 'capabilities') -> 'live'))
WHERE jsonb_typeof("manifest" -> 'capabilities') = 'object' AND jsonb_exists("manifest" -> 'capabilities', 'live');
--> statement-breakpoint
UPDATE "untrusted_plugins"
SET "manifest" = jsonb_set("manifest", '{routes}', (
  SELECT jsonb_agg(CASE WHEN jsonb_typeof(route) = 'object' AND jsonb_exists(route, 'live') THEN (route - 'live'::text) || jsonb_build_object('realtime', route -> 'live') ELSE route END ORDER BY position)
  FROM jsonb_array_elements("manifest" -> 'routes') WITH ORDINALITY AS listed(route, position)
))
WHERE jsonb_typeof("manifest" -> 'routes') = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements("manifest" -> 'routes') AS listed(route) WHERE jsonb_typeof(route) = 'object' AND jsonb_exists(route, 'live'));
