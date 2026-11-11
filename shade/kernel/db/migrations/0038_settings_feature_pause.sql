-- Adds feature_switches.paused_at, paused_reason and resumed_at (a feature SHADE paused after repeated failures, why, and when an admin last resumed it) and error_log.feature (the core feature whose schedule or queued job failed), for the features' fault boundary (decision 0032 point 6).
ALTER TABLE "error_log" ADD COLUMN "feature" text;--> statement-breakpoint
ALTER TABLE "feature_switches" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feature_switches" ADD COLUMN "paused_reason" jsonb;--> statement-breakpoint
ALTER TABLE "feature_switches" ADD COLUMN "resumed_at" timestamp with time zone;