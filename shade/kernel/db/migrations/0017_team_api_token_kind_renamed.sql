-- A token's scope is its kind (naming pull request 8, decisions 0004 point 18 and 0006 point 12): the column
-- `api_tokens.scope` becomes `kind`, its type `api_token_scope` becomes `api_token_kind`, with the same values (`read`,
-- `build`, `mcp`, `data`). The audit entries of tokens (`tokens.manage`) keep the kind under `kind` in their meta, as
-- new ones do. One migration without a release keeping both: nothing is live yet (decision 0002 point 6).
UPDATE "audit_log" SET "meta" = ("meta" - 'scope') || jsonb_build_object('kind', "meta"->'scope')
  WHERE "action" = 'tokens.manage' AND "target_type" = 'api_token' AND "meta" ? 'scope';--> statement-breakpoint
ALTER TYPE "public"."api_token_scope" RENAME TO "api_token_kind";--> statement-breakpoint
ALTER TABLE "api_tokens" RENAME COLUMN "scope" TO "kind";
