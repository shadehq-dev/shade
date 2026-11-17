-- Roles as grants (decision 0050 points 2, 3 and 10, batch P1b part 2): a custom role's `actions`, `field_rules`,
-- `entry_limits` and `manages` become one `grants` list, one grant per action, converted one to one:
-- - each action is a grant `{ "action": … }`;
-- - a collection's field rules go on each of the role's grants of that collection (`fields`), its entry limit on the
--   role's update, delete and publish grants of it (`entries`); rules and limits of a collection the role holds no
--   action of narrowed nothing and are left out;
-- - a plugin role's `manages` is the grant `{ "action": "team.roles.give", "roles": [...] }`.
-- `required`, `declared` and `plugin` stay. Nothing else stores these names: the audit log's meta keeps its own.
ALTER TABLE "custom_roles" ADD COLUMN "grants" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "custom_roles" AS "role" SET "grants" = (
  SELECT coalesce(jsonb_agg("grant" ORDER BY "grant"->>'action' COLLATE "C"), '[]'::jsonb)
  FROM (
    SELECT jsonb_build_object('action', "held"."action")
      || CASE WHEN "match"."parts" IS NOT NULL AND "role"."field_rules" ? "match"."parts"[1]
          AND "role"."field_rules"->"match"."parts"[1] <> '{}'::jsonb
        THEN jsonb_build_object('fields', "role"."field_rules"->"match"."parts"[1]) ELSE '{}'::jsonb END
      || CASE WHEN "match"."parts" IS NOT NULL AND "match"."parts"[2] IN ('update', 'delete', 'publish')
          AND "role"."entry_limits" ? "match"."parts"[1]
        THEN jsonb_build_object('entries', "role"."entry_limits"->"match"."parts"[1]) ELSE '{}'::jsonb END AS "grant"
    FROM (SELECT DISTINCT "value" AS "action" FROM jsonb_array_elements_text("role"."actions")) AS "held"
    CROSS JOIN LATERAL (SELECT regexp_match("held"."action", '^collections\.([^.]+)\.([a-z]+)$') AS "parts") AS "match"
    UNION ALL
    SELECT jsonb_build_object('action', 'team.roles.give', 'roles', "role"."manages")
    WHERE jsonb_array_length("role"."manages") > 0
  ) AS "grants"
);--> statement-breakpoint
ALTER TABLE "custom_roles" DROP COLUMN "actions";--> statement-breakpoint
ALTER TABLE "custom_roles" DROP COLUMN "manages";--> statement-breakpoint
ALTER TABLE "custom_roles" DROP COLUMN "field_rules";--> statement-breakpoint
ALTER TABLE "custom_roles" DROP COLUMN "entry_limits";
