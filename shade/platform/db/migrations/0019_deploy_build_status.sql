ALTER TABLE "deploys" ADD COLUMN "build_status" text;--> statement-breakpoint
ALTER TABLE "deploys" ADD COLUMN "build_error" text;--> statement-breakpoint
ALTER TABLE "deploys" ADD COLUMN "built_at" timestamp with time zone;