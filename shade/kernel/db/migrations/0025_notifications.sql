-- Notifications plugins send at a set time (decision 0010 point 25): `notifications` holds a message planned for later,
-- whom it is for, what it says, when, and how it went.
CREATE TYPE "public"."notification_status" AS ENUM('scheduled', 'sent', 'failed', 'cancelled', 'skipped');--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plugin" text NOT NULL,
	"key" text NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"reply_to" text,
	"send_at" timestamp with time zone NOT NULL,
	"status" "notification_status" DEFAULT 'scheduled' NOT NULL,
	"sent_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_plugin_key_unique" UNIQUE("plugin","key")
);
--> statement-breakpoint
CREATE INDEX "notifications_due_idx" ON "notifications" USING btree ("send_at") WHERE "notifications"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient");