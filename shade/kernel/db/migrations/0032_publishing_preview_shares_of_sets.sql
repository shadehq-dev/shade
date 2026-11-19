-- Preview share links of version sets (E4 point 4): `preview_shares.release_id` becomes `plugin` and `subject`, the plugin
-- that gives the set (`core:<name>` for core's own) and its name for it, indexed together. No foreign key: a set that
-- is gone shows nothing. Before 0.1.0 a plain generated migration (the column dropped and two added), with no conversion of rows.
ALTER TABLE "preview_shares" ADD COLUMN "plugin" text;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD COLUMN "subject" text;--> statement-breakpoint
CREATE INDEX "preview_shares_set_idx" ON "preview_shares" USING btree ("plugin","subject");--> statement-breakpoint
ALTER TABLE "preview_shares" DROP CONSTRAINT "preview_shares_release_id_releases_id_fk";
--> statement-breakpoint
DROP INDEX "preview_shares_release_idx";--> statement-breakpoint
ALTER TABLE "preview_shares" DROP COLUMN "release_id";