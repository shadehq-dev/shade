ALTER TYPE "public"."api_token_scope" ADD VALUE 'data';--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "grants" jsonb DEFAULT '{}'::jsonb NOT NULL;