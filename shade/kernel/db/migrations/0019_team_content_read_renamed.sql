-- Reading published content is `content.read` (naming pull request 10, decision 0004 point 18; the glossary): the
-- action was `site.read`, though it reads every collection's published entries, the site's settings and what
-- plugins add to the content API, not only a website's. Stored where actions are kept: custom roles' actions,
-- permission refusals and plugins' refusals (it is never an audit action). One migration without a release keeping
-- both: nothing is live yet (decision 0002 point 6).
UPDATE "custom_roles" SET "actions" = (
  SELECT coalesce(jsonb_agg(CASE WHEN "action" = 'site.read' THEN 'content.read' ELSE "action" END ORDER BY "position"), '[]'::jsonb)
  FROM jsonb_array_elements_text("custom_roles"."actions") WITH ORDINALITY AS "listed"("action", "position")
) WHERE jsonb_typeof("actions") = 'array' AND "actions" ? 'site.read';--> statement-breakpoint
UPDATE "permission_refusals" SET "last_action" = 'content.read' WHERE "last_action" = 'site.read';--> statement-breakpoint
UPDATE "plugin_refusals" SET "last_action" = 'content.read' WHERE "last_action" = 'site.read';
