CREATE TABLE "notify_channel_choices" (
	"user_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notify_channel_choices_user_id_channel_pk" PRIMARY KEY("user_id","channel")
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "sent_via" text[] DEFAULT '{}'::text[] NOT NULL;