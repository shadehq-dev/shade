-- Moves core's own settings out of the provider registry's provider_settings into the tables their parts own
-- (migration 0062; decision 0049, batch S4): the `alerts` row into security_alert_rules (one row per rule switched),
-- `alerts-checked` into security_alert_checks, `retention` into retention_periods (one row per kind) and `backups` into
-- backup_settings. Who saved them and when go with them. A value that no longer fits (SHADE read such a row as its
-- defaults) is not copied, so it keeps reading as the defaults. The four rows are then deleted; the providers' rows
-- (email, payments, user-accounts) and the plugin manager's `secrets-rotation` stay. Past audit entries keep their
-- target type `provider`.
INSERT INTO "security_alert_rules" ("rule", "enabled", "updated_by", "updated_at")
SELECT "rule"."key", "rule"."value"::boolean, "row"."updated_by", "row"."updated_at"
FROM "provider_settings" AS "row",
  jsonb_each(CASE WHEN jsonb_typeof("row"."settings"->'rules') = 'object' THEN "row"."settings"->'rules' ELSE '{}'::jsonb END) AS "rule"
WHERE "row"."name" = 'alerts' AND jsonb_typeof("rule"."value") = 'boolean';
--> statement-breakpoint
INSERT INTO "security_alert_checks" ("id", "checked_at", "behind")
SELECT true,
  CASE WHEN jsonb_typeof("settings"->'at') = 'string' THEN ("settings"->>'at')::timestamptz END,
  CASE WHEN jsonb_typeof("settings"->'behind') = 'object' THEN "settings"->'behind' ELSE '{}'::jsonb END
FROM "provider_settings"
WHERE "name" = 'alerts-checked';
--> statement-breakpoint
INSERT INTO "retention_periods" ("kind", "days", "updated_by", "updated_at")
SELECT "period"."key", ("period"."value"::numeric)::integer, "row"."updated_by", "row"."updated_at"
FROM "provider_settings" AS "row",
  jsonb_each(CASE WHEN jsonb_typeof("row"."settings"->'days') = 'object' THEN "row"."settings"->'days' ELSE '{}'::jsonb END) AS "period"
WHERE "row"."name" = 'retention'
  AND jsonb_typeof("period"."value") = 'number'
  AND "period"."value"::numeric = trunc("period"."value"::numeric)
  AND "period"."value"::numeric >= 1;
--> statement-breakpoint
INSERT INTO "backup_settings" ("id", "cron", "keep_daily", "keep_weekly", "keep_monthly", "updated_by", "updated_at")
SELECT true, btrim("settings"->>'cron'), ("settings"->'keep'->>'daily')::integer, ("settings"->'keep'->>'weekly')::integer,
  ("settings"->'keep'->>'monthly')::integer, "updated_by", "updated_at"
FROM "provider_settings"
WHERE "name" = 'backups'
  AND jsonb_typeof("settings"->'cron') = 'string'
  AND length(btrim("settings"->>'cron')) BETWEEN 1 AND 100
  AND jsonb_typeof("settings"->'keep'->'daily') = 'number'
  AND jsonb_typeof("settings"->'keep'->'weekly') = 'number'
  AND jsonb_typeof("settings"->'keep'->'monthly') = 'number'
  AND ("settings"->'keep'->>'daily') ~ '^[0-9]+$' AND ("settings"->'keep'->>'daily')::integer BETWEEN 1 AND 366
  AND ("settings"->'keep'->>'weekly') ~ '^[0-9]+$' AND ("settings"->'keep'->>'weekly')::integer BETWEEN 0 AND 104
  AND ("settings"->'keep'->>'monthly') ~ '^[0-9]+$' AND ("settings"->'keep'->>'monthly')::integer BETWEEN 0 AND 120;
--> statement-breakpoint
DELETE FROM "provider_settings" WHERE "name" IN ('alerts', 'alerts-checked', 'retention', 'backups');
