-- Notify's channels are notification methods (batch FO6a, 19 November 2026; decision 0056, decision 0049 point 9.6): the table
-- `notify_channel_choices` is `notification_method_choices` (its column `channel` is `method`) and `notifications.sent_via` is
-- `notifications.methods`. Not in production, so no rows move.
CREATE TABLE "notification_method_choices" (
	"user_id" uuid NOT NULL,
	"method" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_method_choices_user_id_method_pk" PRIMARY KEY("user_id","method")
);
--> statement-breakpoint
DROP TABLE "notify_channel_choices" CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "methods" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" DROP COLUMN "sent_via";