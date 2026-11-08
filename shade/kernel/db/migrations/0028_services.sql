-- The client's services (decision 0024, shade-services plan step H2): `services` holds each service's declaration and
-- its approval, and an approved service gets a token of its own: the token kind `service`, whose actions are kept in
-- the new `api_tokens.actions` (`[]` for every other kind).
CREATE TYPE "public"."service_status" AS ENUM('pending', 'approved', 'revoked');--> statement-breakpoint
ALTER TYPE "public"."api_token_kind" ADD VALUE 'service';--> statement-breakpoint
CREATE TABLE "services" (
	"name" text PRIMARY KEY NOT NULL,
	"description" text NOT NULL,
	"declaration" jsonb NOT NULL,
	"image_digest" text NOT NULL,
	"status" "service_status" DEFAULT 'pending' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"token_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "actions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_approved_by_team_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;