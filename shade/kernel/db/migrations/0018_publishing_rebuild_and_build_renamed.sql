-- Rebuild and build (naming pull request 9, decision 0004 point 18; decisions 0008, 0013, 0017): asking the frontends
-- to build is a rebuild, what a frontend runs is a build, and a frontend's webhook is its build hook. "Deploy" keeps
-- only its meaning of shipping a new SHADE image. One migration without a release keeping both: nothing is live yet
-- (decision 0002 point 6).
-- Stored action names move with the code, each once: `deploy.read`, `deploy.trigger` and `deploy.request` →
-- `rebuild.read`, `rebuild.trigger` and `rebuild.request`, `deploy.report` → `build.report` (custom roles' actions,
-- the audit log, permission refusals and plugins' refusals). The audit log's summaries stay as they were written.
-- A frontend's `deploy_webhook_url` and `last_deploy_*` are `build_hook_url` and `last_rebuild_*`. Rows are changed
-- first; the statements that lock a table (`ALTER TABLE`) come last.
UPDATE "custom_roles" SET "actions" = (
  SELECT coalesce(jsonb_agg(CASE
    WHEN "action" = 'deploy.report' THEN 'build.report'
    WHEN "action" IN ('deploy.read', 'deploy.trigger', 'deploy.request') THEN 'rebuild.' || substr("action", 8)
    ELSE "action" END ORDER BY "position"), '[]'::jsonb)
  FROM jsonb_array_elements_text("custom_roles"."actions") WITH ORDINALITY AS "listed"("action", "position")
) WHERE jsonb_typeof("actions") = 'array';--> statement-breakpoint
UPDATE "audit_log" SET "action" = CASE
    WHEN "action" = 'deploy.report' THEN 'build.report'
    ELSE 'rebuild.' || substr("action", 8) END
WHERE "action" IN ('deploy.read', 'deploy.trigger', 'deploy.request', 'deploy.report');--> statement-breakpoint
UPDATE "permission_refusals" SET "last_action" = CASE
    WHEN "last_action" = 'deploy.report' THEN 'build.report'
    ELSE 'rebuild.' || substr("last_action", 8) END
WHERE "last_action" IN ('deploy.read', 'deploy.trigger', 'deploy.request', 'deploy.report');--> statement-breakpoint
UPDATE "plugin_refusals" SET "last_action" = CASE
    WHEN "last_action" = 'deploy.report' THEN 'build.report'
    ELSE 'rebuild.' || substr("last_action", 8) END
WHERE "last_action" IN ('deploy.read', 'deploy.trigger', 'deploy.request', 'deploy.report');--> statement-breakpoint
ALTER TABLE "frontends" RENAME COLUMN "deploy_webhook_url" TO "build_hook_url";--> statement-breakpoint
ALTER TABLE "frontends" RENAME COLUMN "last_deploy_at" TO "last_rebuild_at";--> statement-breakpoint
ALTER TABLE "frontends" RENAME COLUMN "last_deploy_ok" TO "last_rebuild_ok";--> statement-breakpoint
ALTER TABLE "frontends" RENAME COLUMN "last_deploy_error" TO "last_rebuild_error";
