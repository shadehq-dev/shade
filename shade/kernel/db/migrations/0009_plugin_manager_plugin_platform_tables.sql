-- The plugin platform's tables (decisions 0003, 0007, 0008, 0010; the plugin platform's scaffold): capability states
-- (`plugin_capabilities`), processes' status per worker (`plugin_process_status`), plugins' own health checks
-- (`plugin_health_checks`), approved and pending server packages (`plugin_approvals`, `plugin_package_pending`) and
-- every plugin's kv (`plugin_kv`). Only adds: nothing reads or writes them until each is built.
CREATE TABLE "plugin_kv" (
	"plugin" text NOT NULL,
	"key" text NOT NULL,
	"user_id" uuid,
	"value" jsonb,
	"counter" bigint,
	"expires_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_kv_plugin_key_pk" PRIMARY KEY("plugin","key")
);
--> statement-breakpoint
CREATE TABLE "plugin_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"hash" text NOT NULL,
	"checks" jsonb NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "plugin_package_pending" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"package" jsonb NOT NULL,
	"hash" text NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_capabilities" (
	"plugin" text NOT NULL,
	"capability" text NOT NULL,
	"state" text NOT NULL,
	"reason" text,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"agreed_by" uuid,
	"agreed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_capabilities_plugin_capability_pk" PRIMARY KEY("plugin","capability"),
	CONSTRAINT "plugin_capabilities_state_check" CHECK ("plugin_capabilities"."state" in ('active', 'skipped')),
	CONSTRAINT "plugin_capabilities_reason_check" CHECK ("plugin_capabilities"."reason" is null or "plugin_capabilities"."reason" in ('admin', 'trust', 'unavailable', 'invalid'))
);
--> statement-breakpoint
CREATE TABLE "plugin_health_checks" (
	"plugin" text PRIMARY KEY NOT NULL,
	"ok" boolean NOT NULL,
	"note" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_process_status" (
	"plugin" text NOT NULL,
	"process" text NOT NULL,
	"holder" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"restarts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_process_status_plugin_process_holder_pk" PRIMARY KEY("plugin","process","holder"),
	CONSTRAINT "plugin_process_status_mode_check" CHECK ("plugin_process_status"."mode" in ('singleton', 'per-instance')),
	CONSTRAINT "plugin_process_status_status_check" CHECK ("plugin_process_status"."status" in ('starting', 'running', 'backoff', 'failed', 'stopped')),
	CONSTRAINT "plugin_process_status_last_error_check" CHECK (char_length("plugin_process_status"."last_error") <= 500)
);
--> statement-breakpoint
ALTER TABLE "plugin_approvals" ADD CONSTRAINT "plugin_approvals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_package_pending" ADD CONSTRAINT "plugin_package_pending_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plugin_capabilities" ADD CONSTRAINT "plugin_capabilities_agreed_by_users_id_fk" FOREIGN KEY ("agreed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plugin_kv_user_id_idx" ON "plugin_kv" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "plugin_approvals_name_idx" ON "plugin_approvals" USING btree ("name");--> statement-breakpoint
CREATE INDEX "plugin_approvals_hash_idx" ON "plugin_approvals" USING btree ("hash");--> statement-breakpoint
CREATE INDEX "plugin_process_status_updated_at_idx" ON "plugin_process_status" USING btree ("updated_at");