-- Private files of trusted plugins (decision 0010 point 21): `plugin_files` holds each file's key, content type, size
-- and bytes, in Postgres and never served.
CREATE TABLE "plugin_files" (
	"plugin" text NOT NULL,
	"key" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"body" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_files_plugin_key_pk" PRIMARY KEY("plugin","key")
);
--> statement-breakpoint
CREATE INDEX "plugin_files_plugin_created_at_idx" ON "plugin_files" USING btree ("plugin","created_at");