-- Permission refusals of a plugin acting as itself, per plugin and hour, for the plugin refusal alert (decision 0055,
-- platform plan step 3). A new table; nothing stored changes.
CREATE TABLE "plugin_refusals" (
	"plugin" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"last_action" text NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_refusals_plugin_hour_pk" PRIMARY KEY("plugin","hour")
);
--> statement-breakpoint
CREATE INDEX "plugin_refusals_hour_idx" ON "plugin_refusals" USING btree ("hour");