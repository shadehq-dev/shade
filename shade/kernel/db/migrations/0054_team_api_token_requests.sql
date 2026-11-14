-- A request log per API token (decision 0006 point 12; shade-workspace: plans/kernel-additions-2026-11-14.md, KA9): each
-- token's recent calls with the route's pattern, the status, the duration and the client as a keyed hash, never the IP.
CREATE TABLE "api_token_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"method" text NOT NULL,
	"route" text NOT NULL,
	"status" smallint NOT NULL,
	"duration_ms" integer NOT NULL,
	"client_key" text
);
--> statement-breakpoint
ALTER TABLE "api_token_requests" ADD CONSTRAINT "api_token_requests_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_token_requests_token_id_at_idx" ON "api_token_requests" USING btree ("token_id","at");--> statement-breakpoint
CREATE INDEX "api_token_requests_at_idx" ON "api_token_requests" USING btree ("at");
