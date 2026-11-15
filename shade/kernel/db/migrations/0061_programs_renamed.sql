-- The client's services are programs (decision 0049, shade-workspace: plans/core-boundary-batches-2026-11-15.md, A5):
-- the table `services` and its type `service_status` become `programs` and `program_status`, with their keys, and the
-- token kind `service` becomes `program`. What SHADE stored under the old names is rewritten once: the audit log's
-- `services.*` actions with their target type `service`, and a program's work as `service:<name>` (summaries stay as
-- written); the refusals' last actions (`services.*`, `capability.services`); plugins' capability states; the alert rule
-- and its switch; the queue `services.erase-accounts`; and the error log's feature `services`. A signed package's
-- `capabilities.services` is read as `programs` when it is loaded (its signature covers the file).
ALTER TABLE "services" RENAME TO "programs";--> statement-breakpoint
ALTER TABLE "programs" RENAME CONSTRAINT "services_pkey" TO "programs_pkey";--> statement-breakpoint
ALTER TABLE "programs" RENAME CONSTRAINT "services_approved_by_team_members_id_fk" TO "programs_approved_by_team_members_id_fk";--> statement-breakpoint
ALTER TABLE "programs" RENAME CONSTRAINT "services_token_id_api_tokens_id_fk" TO "programs_token_id_api_tokens_id_fk";--> statement-breakpoint
ALTER TYPE "public"."service_status" RENAME TO "program_status";--> statement-breakpoint
ALTER TYPE "public"."api_token_kind" RENAME VALUE 'service' TO 'program';--> statement-breakpoint
UPDATE "audit_log" SET
  "action" = 'programs.' || substr("action", 10),
  "target_type" = CASE "target_type" WHEN 'service' THEN 'program' ELSE "target_type" END
WHERE "action" LIKE 'services.%';--> statement-breakpoint
UPDATE "audit_log" SET "actor_name" = 'program:' || substr("actor_name", 9) WHERE "actor_name" LIKE 'service:%';--> statement-breakpoint
UPDATE "permission_refusals" SET "last_action" = 'programs.' || substr("last_action", 10) WHERE "last_action" LIKE 'services.%';--> statement-breakpoint
UPDATE "plugin_refusals" SET "last_action" = CASE
    WHEN "last_action" = 'capability.services' THEN 'capability.programs'
    ELSE 'programs.' || substr("last_action", 10) END
WHERE "last_action" = 'capability.services' OR "last_action" LIKE 'services.%';--> statement-breakpoint
UPDATE "plugin_capabilities" SET "capability" = 'programs' WHERE "capability" = 'services';--> statement-breakpoint
UPDATE "security_alerts" SET "rule" = 'programs' WHERE "rule" = 'services';--> statement-breakpoint
UPDATE "provider_settings" SET "settings" = jsonb_set("settings" #- '{rules,services}', '{rules,programs}', "settings"->'rules'->'services')
WHERE "name" = 'alerts' AND jsonb_typeof("settings"->'rules') = 'object' AND "settings"->'rules' ? 'services';--> statement-breakpoint
UPDATE "queue_outbox" SET "queue" = 'programs.erase-accounts' WHERE "queue" = 'services.erase-accounts';--> statement-breakpoint
UPDATE "error_log" SET "feature" = 'programs' WHERE "feature" = 'services';
