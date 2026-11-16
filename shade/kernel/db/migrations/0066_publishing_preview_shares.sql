-- Core previews of entries and releases (C14, built in T1 of shade-workspace: plans/core-boundary-batches-2026-11-15.md):
-- each frontend may name its preview route (frontends.preview_path), and share links (previews living up to 7 days)
-- are kept so they can be listed and revoked (preview_shares; the token is never stored).
CREATE TABLE "preview_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection" text,
	"entry_id" text,
	"version_id" uuid,
	"release_id" uuid,
	"frontend_id" uuid NOT NULL,
	"locale" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid
);
--> statement-breakpoint
ALTER TABLE "frontends" ADD COLUMN "preview_path" text;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_frontend_id_frontends_id_fk" FOREIGN KEY ("frontend_id") REFERENCES "public"."frontends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_revoked_by_team_members_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "preview_shares_entry_idx" ON "preview_shares" USING btree ("collection","entry_id");--> statement-breakpoint
CREATE INDEX "preview_shares_release_idx" ON "preview_shares" USING btree ("release_id");