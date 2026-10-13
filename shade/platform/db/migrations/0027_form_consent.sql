ALTER TABLE "forms" ADD COLUMN "consent" text;--> statement-breakpoint
ALTER TABLE "forms_locales" ADD COLUMN "consent" text;--> statement-breakpoint
ALTER TABLE "forms_versions" ADD COLUMN "consent" text;--> statement-breakpoint
ALTER TABLE "forms_versions_locales" ADD COLUMN "consent" text;