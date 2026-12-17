-- Every table of core, from scratch: generated from the tables in code (`*.sql.ts`) when core's 54 migrations
-- (0000-0053) were squashed into this one baseline (the second migration squash, 17 December 2026; decision 0002
-- point 6: until 0.1.0 there are no live instances). A database migrated by the earlier history is refused by the
-- runner with a message to reset it (kernel/db/migrate.ts). Written by hand at the end: search_normalize(text),
-- which removes accents with the unaccent extension where the database allows it and leaves the text as it is where
-- it does not (decision 0005 point 12.1).
CREATE TYPE "public"."via" AS ENUM('admin', 'api', 'mcp', 'cli');--> statement-breakpoint
CREATE TYPE "public"."hold_claim_status" AS ENUM('waiting', 'offered', 'accepted', 'withdrawn', 'lapsed');--> statement-breakpoint
CREATE TYPE "public"."hold_status" AS ENUM('held', 'confirmed', 'taken', 'released', 'expired');--> statement-breakpoint
CREATE TYPE "public"."vat_kind" AS ENUM('standard', 'reduced');--> statement-breakpoint
CREATE TYPE "public"."entry_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."notification_status" AS ENUM('scheduled', 'sending', 'sent', 'failed', 'cancelled', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."program_status" AS ENUM('pending', 'approved', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('admin', 'editor', 'ai');--> statement-breakpoint
CREATE TYPE "public"."api_token_kind" AS ENUM('read', 'mcp', 'data', 'build', 'program', 'automation');--> statement-breakpoint
CREATE TYPE "public"."team_link_kind" AS ENUM('password', 'email', 'passkey');--> statement-breakpoint
CREATE TABLE "counters" (
	"owner" text NOT NULL,
	"kind" text NOT NULL,
	"value" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counters_owner_kind_pk" PRIMARY KEY("owner","kind")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"source" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"caused_by" jsonb,
	"parent_id" uuid,
	"depth" smallint DEFAULT 0 NOT NULL,
	"request_id" text,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_switches" (
	"name" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"paused_at" timestamp with time zone,
	"paused_reason" jsonb,
	"resumed_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "personal_data_index" (
	"hash" text NOT NULL,
	"kind" text NOT NULL,
	"entity" text NOT NULL,
	"id" text NOT NULL,
	"state" text NOT NULL,
	"field_path" text NOT NULL,
	CONSTRAINT "personal_data_index_entity_id_state_field_path_hash_pk" PRIMARY KEY("entity","id","state","field_path","hash")
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"key" text NOT NULL,
	"route" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" text NOT NULL,
	"response_status" integer,
	"response_body" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_key_route_pk" PRIMARY KEY("key","route")
);
--> statement-breakpoint
CREATE TABLE "provider_settings" (
	"name" text PRIMARY KEY NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secrets" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "queue_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"queue" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"caused_by" text,
	"trace_parent" text,
	"key" text,
	"sent_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"outcome" text,
	"attempts" integer,
	"error" text,
	"event_id" uuid,
	CONSTRAINT "queue_outbox_finished_outcome_check" CHECK ("queue_outbox"."finished_at" is null or "queue_outbox"."outcome" is not null)
);
--> statement-breakpoint
CREATE TABLE "references" (
	"from_entity" text NOT NULL,
	"from_id" text NOT NULL,
	"field_path" text NOT NULL,
	"to_entity" text NOT NULL,
	"to_id" text NOT NULL,
	"state" text NOT NULL,
	CONSTRAINT "references_from_entity_from_id_field_path_to_entity_to_id_state_pk" PRIMARY KEY("from_entity","from_id","field_path","to_entity","to_id","state")
);
--> statement-breakpoint
CREATE TABLE "data_migrations" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"cursor" jsonb,
	"batches" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"total" integer,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_migrations_state_check" CHECK ("data_migrations"."state" in ('pending', 'running', 'done', 'failed', 'paused')),
	CONSTRAINT "data_migrations_finished_check" CHECK (("data_migrations"."state" in ('done', 'failed')) = ("data_migrations"."finished_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "upgrade_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shade_from" text,
	"shade_to" text NOT NULL,
	"modules_from" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"modules_to" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"migrations" jsonb DEFAULT '{"core":[],"modules":{}}'::jsonb NOT NULL,
	"ran_by" text NOT NULL,
	"backup_id" text,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "row_security_applied" (
	"id" text PRIMARY KEY NOT NULL,
	"hash" text NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consent_configurations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hash" text NOT NULL,
	"categories" jsonb NOT NULL,
	"shade_version" text NOT NULL,
	"live_from" timestamp with time zone DEFAULT now() NOT NULL,
	"live_to" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "consent_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"configuration_id" uuid NOT NULL,
	"choices" jsonb NOT NULL,
	"account_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sample_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flavour" text NOT NULL,
	"module" text NOT NULL,
	"table" text NOT NULL,
	"row_id" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sample_items_module_table_row_unique" UNIQUE("module","table","row_id")
);
--> statement-breakpoint
CREATE TABLE "retention_periods" (
	"kind" text PRIMARY KEY NOT NULL,
	"days" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_periods_days_positive" CHECK ("retention_periods"."days" >= 1)
);
--> statement-breakpoint
CREATE TABLE "account_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "account_logins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_logins_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "account_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"role" text NOT NULL,
	"scope" text,
	"scope_table" text,
	"given_by_team_member" uuid,
	"given_by_account" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_roles_account_role_scope_key" UNIQUE NULLS NOT DISTINCT("account_id","role","scope_table","scope"),
	CONSTRAINT "account_roles_scope_table_check" CHECK (("account_roles"."scope" is null) = ("account_roles"."scope_table" is null))
);
--> statement-breakpoint
CREATE TABLE "account_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"account_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "account_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "organisation_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"email" text NOT NULL,
	"rank" text NOT NULL,
	"invited_by_account" uuid,
	"invited_by_team_member" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_invites_organisation_email_key" UNIQUE("organisation_id","email"),
	CONSTRAINT "organisation_invites_rank_check" CHECK ("organisation_invites"."rank" in ('owner', 'manager', 'member'))
);
--> statement-breakpoint
CREATE TABLE "organisation_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"rank" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_members_organisation_account_key" UNIQUE("organisation_id","account_id"),
	CONSTRAINT "organisation_members_rank_check" CHECK ("organisation_members"."rank" in ('owner', 'manager', 'member'))
);
--> statement-breakpoint
CREATE TABLE "organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard_layouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid,
	"cards" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"actor_name" text,
	"actor_module" text,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text,
	"summary" text NOT NULL,
	"meta" jsonb,
	"via" "via" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"outcome" text DEFAULT 'running' NOT NULL,
	"backup_id" text,
	"bytes" bigint,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"tables" integer,
	CONSTRAINT "backup_runs_kind_check" CHECK ("backup_runs"."kind" in ('backup', 'rehearsal')),
	CONSTRAINT "backup_runs_outcome_check" CHECK ("backup_runs"."outcome" in ('running', 'ok', 'failed')),
	CONSTRAINT "backup_runs_finished_check" CHECK (("backup_runs"."outcome" = 'running') = ("backup_runs"."finished_at" is null))
);
--> statement-breakpoint
CREATE TABLE "backup_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"cron" text NOT NULL,
	"keep_daily" integer NOT NULL,
	"keep_weekly" integer NOT NULL,
	"keep_monthly" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_settings_one_row" CHECK ("backup_settings"."id")
);
--> statement-breakpoint
CREATE TABLE "backup_secrets_copy" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"fingerprint" text NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_secrets_copy_one_row" CHECK ("backup_secrets_copy"."id")
);
--> statement-breakpoint
CREATE TABLE "codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"purpose" text NOT NULL,
	"subject" text NOT NULL,
	"hash" text NOT NULL,
	"contact_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"max_uses" integer NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fiscal_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"series" text NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
	"country" text DEFAULT 'EU' NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"kept_until" timestamp with time zone NOT NULL,
	"contact_id" uuid,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"body" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hold_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"resource" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"holder" text,
	"group" text,
	"status" "hold_claim_status" DEFAULT 'waiting' NOT NULL,
	"offer_hold_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "hold_claims_quantity_check" CHECK ("hold_claims"."quantity" > 0),
	CONSTRAINT "hold_claims_range_check" CHECK (("hold_claims"."starts_at" is null) = ("hold_claims"."ends_at" is null) and ("hold_claims"."starts_at" is null or "hold_claims"."starts_at" < "hold_claims"."ends_at"))
);
--> statement-breakpoint
CREATE TABLE "holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"resource" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"during" "tstzrange" GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
	"holders" text[] DEFAULT '{}'::text[] NOT NULL,
	"group" text,
	"status" "hold_status" DEFAULT 'held' NOT NULL,
	"expires_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holds_quantity_check" CHECK ("holds"."quantity" > 0),
	CONSTRAINT "holds_range_check" CHECK (("holds"."starts_at" is null) = ("holds"."ends_at" is null) and ("holds"."starts_at" is null or "holds"."starts_at" < "holds"."ends_at")),
	CONSTRAINT "holds_expiry_check" CHECK ("holds"."status" <> 'held' or "holds"."expires_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"postal_code" text NOT NULL,
	"city" text NOT NULL,
	"region" text,
	"country" text NOT NULL,
	"main" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "locations_country_check" CHECK ("locations"."country" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "mailing_list_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module" text NOT NULL,
	"list" text NOT NULL,
	"contact_id" uuid NOT NULL,
	"status" text NOT NULL,
	"consent_text" text NOT NULL,
	"source" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirm_token_hash" text,
	"confirm_expires_at" timestamp with time zone,
	"confirm_sent_at" timestamp with time zone,
	"unsubscribe_token" text NOT NULL,
	"unsubscribed_at" timestamp with time zone,
	"ended_by" text
);
--> statement-breakpoint
CREATE TABLE "number_series" (
	"owner" text NOT NULL,
	"series" text NOT NULL,
	"year" integer NOT NULL,
	"last" integer NOT NULL,
	CONSTRAINT "number_series_owner_series_year_pk" PRIMARY KEY("owner","series","year"),
	CONSTRAINT "number_series_last_check" CHECK ("number_series"."last" > 0)
);
--> statement-breakpoint
CREATE TABLE "tax_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"vies" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "tax_settings_one_row" CHECK ("tax_settings"."id")
);
--> statement-breakpoint
CREATE TABLE "vat_rates" (
	"country" text NOT NULL,
	"kind" "vat_kind" NOT NULL,
	"rate" numeric(4, 1),
	"pending_rate" numeric(4, 1),
	"pending_from" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "vat_rates_country_kind_pk" PRIMARY KEY("country","kind"),
	CONSTRAINT "vat_rates_range_check" CHECK (("vat_rates"."rate" is null or "vat_rates"."rate" between 0 and 30) and ("vat_rates"."pending_rate" is null or "vat_rates"."pending_rate" between 0 and 30)),
	CONSTRAINT "vat_rates_pending_check" CHECK (("vat_rates"."pending_rate" is null) = ("vat_rates"."pending_from" is null))
);
--> statement-breakpoint
CREATE TABLE "terms_acceptances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"terms" text NOT NULL,
	"version" text NOT NULL,
	"text" text NOT NULL,
	"contact_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"withdrawal" text NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "time_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"key" text NOT NULL,
	"rules" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"module" text NOT NULL,
	"kind" text NOT NULL,
	"message" jsonb NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"response_status" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"transport" text NOT NULL,
	"target" jsonb NOT NULL,
	"kinds" jsonb NOT NULL,
	"secret_sealed" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"confirmed_at" timestamp with time zone,
	"language" text,
	"account_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "entry_ai_versions" (
	"collection" text NOT NULL,
	"version_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entry_ai_versions_collection_version_id_pk" PRIMARY KEY("collection","version_id")
);
--> statement-breakpoint
CREATE TABLE "entry_groups" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"group_id" uuid NOT NULL,
	CONSTRAINT "entry_groups_collection_entry_id_group_id_pk" PRIMARY KEY("collection","entry_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "entry_trash" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"title" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_by" uuid,
	CONSTRAINT "entry_trash_collection_entry_id_pk" PRIMARY KEY("collection","entry_id")
);
--> statement-breakpoint
CREATE TABLE "public_paths" (
	"key" text PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"live" boolean DEFAULT false NOT NULL,
	"collection" text DEFAULT '' NOT NULL,
	"slug" text DEFAULT '' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"noindex" boolean DEFAULT false NOT NULL,
	"entry_published_at" text DEFAULT '' NOT NULL,
	"entry_updated_at" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "build_hook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"frontend_id" uuid,
	"module" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"reasons" jsonb NOT NULL,
	"response_status" integer,
	"error" text,
	"requested_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"build_status" text,
	"build_error" text,
	"built_at" timestamp with time zone,
	CONSTRAINT "build_hook_deliveries_one_owner" CHECK (("build_hook_deliveries"."frontend_id" is null) <> ("build_hook_deliveries"."module" is null))
);
--> statement-breakpoint
CREATE TABLE "frontends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"build_hook_url" text,
	"preview_path" text,
	"links_path" text,
	"last_build_at" timestamp with time zone,
	"last_build_ok" boolean,
	"last_build_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "frontends_origin_unique" UNIQUE("origin")
);
--> statement-breakpoint
CREATE TABLE "preview_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection" text,
	"entry_id" text,
	"version_id" uuid,
	"module" text,
	"subject" text,
	"frontend_id" uuid NOT NULL,
	"locale" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid
);
--> statement-breakpoint
CREATE TABLE "purge_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"fronts" text NOT NULL,
	"frontend_id" uuid,
	"driver" text NOT NULL,
	"cdn_id" text,
	"url" text,
	"token_sealed" text NOT NULL,
	"pending" jsonb,
	"pending_seq" integer DEFAULT 0 NOT NULL,
	"last_purge_at" timestamp with time zone,
	"last_purge_ok" boolean,
	"last_purge_error" text,
	"last_purge_status" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"to" jsonb NOT NULL,
	"subject" text NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"provider_message_id" text,
	"kind" text DEFAULT 'transactional' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_objections" (
	"address_hash" text PRIMARY KEY NOT NULL,
	"since" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"reason" text NOT NULL,
	"source" text NOT NULL,
	"code" text,
	"soft_count" integer DEFAULT 0 NOT NULL,
	"until" timestamp with time zone,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_templates" (
	"template" text NOT NULL,
	"language" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_templates_template_language_pk" PRIMARY KEY("template","language")
);
--> statement-breakpoint
CREATE TABLE "security_alert_checks" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"checked_at" timestamp with time zone,
	"behind" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "security_alert_checks_one_row" CHECK ("security_alert_checks"."id")
);
--> statement-breakpoint
CREATE TABLE "security_alert_rules" (
	"rule" text PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "error_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fingerprint" text NOT NULL,
	"source" text NOT NULL,
	"level" text DEFAULT 'error' NOT NULL,
	"module" text,
	"feature" text,
	"scope" text,
	"reported" text DEFAULT 'server' NOT NULL,
	"name" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"request_id" text,
	"method" text,
	"path" text,
	"version" text NOT NULL,
	"release" text,
	"count" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"reopened_at" timestamp with time zone,
	CONSTRAINT "error_log_fingerprint_unique" UNIQUE("fingerprint")
);
--> statement-breakpoint
CREATE TABLE "error_log_hours" (
	"group_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "error_log_hours_group_id_hour_pk" PRIMARY KEY("group_id","hour")
);
--> statement-breakpoint
CREATE TABLE "module_refusals" (
	"module" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"last_action" text NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_refusals_module_hour_pk" PRIMARY KEY("module","hour")
);
--> statement-breakpoint
CREATE TABLE "permission_refusals" (
	"actor_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"last_action" text NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "permission_refusals_actor_id_hour_pk" PRIMARY KEY("actor_id","hour")
);
--> statement-breakpoint
CREATE TABLE "security_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule" text NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"items" jsonb NOT NULL,
	"actor_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"emailed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "module_files" (
	"module" text NOT NULL,
	"key" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"body" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_files_module_key_pk" PRIMARY KEY("module","key")
);
--> statement-breakpoint
CREATE TABLE "module_kv" (
	"module" text NOT NULL,
	"key" text NOT NULL,
	"account_id" uuid,
	"value" jsonb,
	"counter" bigint,
	"expires_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_kv_module_key_pk" PRIMARY KEY("module","key")
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filename" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"alt" text DEFAULT '' NOT NULL,
	"focal" jsonb,
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "media_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "media_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid NOT NULL,
	"locale" text NOT NULL,
	"alt" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_orphans" (
	"storage_key" text PRIMARY KEY NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module" text NOT NULL,
	"key" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"reply_to" text,
	"send_at" timestamp with time zone NOT NULL,
	"status" "notification_status" DEFAULT 'scheduled' NOT NULL,
	"sent_at" timestamp with time zone,
	"methods" text[] DEFAULT '{}'::text[] NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_module_key_unique" UNIQUE("module","key")
);
--> statement-breakpoint
CREATE TABLE "notification_method_choices" (
	"account_id" uuid NOT NULL,
	"method" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_method_choices_account_id_method_pk" PRIMARY KEY("account_id","method")
);
--> statement-breakpoint
CREATE TABLE "limit_usage" (
	"limit" text NOT NULL,
	"period" text DEFAULT '' NOT NULL,
	"used" bigint NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"alerted" text,
	CONSTRAINT "limit_usage_limit_period_pk" PRIMARY KEY("limit","period")
);
--> statement-breakpoint
CREATE TABLE "maintenance" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"on" boolean DEFAULT false NOT NULL,
	"message" text,
	"since" timestamp with time zone,
	"by_name" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_singleton" CHECK ("maintenance"."id" = 1),
	CONSTRAINT "maintenance_message_length" CHECK (char_length("maintenance"."message") <= 200)
);
--> statement-breakpoint
CREATE TABLE "module_approvals" (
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
CREATE TABLE "module_package_pending" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"package" jsonb NOT NULL,
	"hash" text NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_capabilities" (
	"module" text NOT NULL,
	"capability" text NOT NULL,
	"state" text NOT NULL,
	"reason" text,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"agreed_by" uuid,
	"agreed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_capabilities_module_capability_pk" PRIMARY KEY("module","capability"),
	CONSTRAINT "module_capabilities_state_check" CHECK ("module_capabilities"."state" in ('active', 'skipped')),
	CONSTRAINT "module_capabilities_reason_check" CHECK ("module_capabilities"."reason" is null or "module_capabilities"."reason" in ('admin', 'trust', 'unavailable', 'invalid'))
);
--> statement-breakpoint
CREATE TABLE "module_setup" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"finished_by" uuid,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_setup_singleton" CHECK ("module_setup"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "module_health_checks" (
	"module" text PRIMARY KEY NOT NULL,
	"ok" boolean NOT NULL,
	"outcome" text DEFAULT 'answered' NOT NULL,
	"note" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_backups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module" text NOT NULL,
	"version" text NOT NULL,
	"rows" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "modules" (
	"name" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secrets" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module" text NOT NULL,
	"provider" text NOT NULL,
	"account" text NOT NULL,
	"access_token_sealed" text NOT NULL,
	"refresh_token_sealed" text,
	"expires_at" timestamp with time zone,
	"scope" text,
	"refreshing_until" timestamp with time zone,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_error" text,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_oauth_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"module" text NOT NULL,
	"provider" text NOT NULL,
	"account" text NOT NULL,
	"verifier_sealed" text NOT NULL,
	"session_hash" text NOT NULL,
	"team_member_id" uuid NOT NULL,
	"return_to" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_outbound_limits" (
	"module" text PRIMARY KEY NOT NULL,
	"calls_per_minute" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_outbound_limits_calls_check" CHECK ("module_outbound_limits"."calls_per_minute" >= 1 AND "module_outbound_limits"."calls_per_minute" <= 120)
);
--> statement-breakpoint
CREATE TABLE "instance_restarts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_packages" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"package" jsonb NOT NULL,
	"signed_by" text,
	"signer" text,
	"approval_id" uuid,
	"installed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_previous_packages" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"package" jsonb NOT NULL,
	"signed_by" text,
	"approval_id" uuid,
	"installed_by" uuid,
	"capabilities" jsonb NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_staged_packages" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"package" jsonb NOT NULL,
	"signed_by" text NOT NULL,
	"accepted" jsonb NOT NULL,
	"staged_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "module_process_status" (
	"module" text NOT NULL,
	"process" text NOT NULL,
	"holder" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"restarts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"note" text,
	"connections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"restart_requested_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_process_status_module_process_holder_pk" PRIMARY KEY("module","process","holder"),
	CONSTRAINT "module_process_status_mode_check" CHECK ("module_process_status"."mode" in ('singleton', 'per-instance')),
	CONSTRAINT "module_process_status_status_check" CHECK ("module_process_status"."status" in ('starting', 'running', 'backoff', 'failed', 'stopped')),
	CONSTRAINT "module_process_status_last_error_check" CHECK (char_length("module_process_status"."last_error") <= 500),
	CONSTRAINT "module_process_status_note_check" CHECK (char_length("module_process_status"."note") <= 200)
);
--> statement-breakpoint
CREATE TABLE "module_revocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"key_id" text,
	"sequence" integer NOT NULL,
	"arrived_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_revocations_kind_value_unique" UNIQUE("kind","value")
);
--> statement-breakpoint
CREATE TABLE "untrusted_module_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"allowed" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "untrusted_modules" (
	"name" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"code" text NOT NULL,
	"installed_by" uuid,
	"signed_by" text,
	"stopped_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "programs" (
	"name" text PRIMARY KEY NOT NULL,
	"description" text NOT NULL,
	"declaration" jsonb NOT NULL,
	"image_digest" text NOT NULL,
	"status" "program_status" DEFAULT 'pending' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"token_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"language" text NOT NULL,
	"kind" text NOT NULL,
	"version_id" text,
	"title" text DEFAULT '' NOT NULL,
	"slug" text,
	"parts" jsonb NOT NULL,
	"vector" "tsvector" NOT NULL,
	"fingerprint" text NOT NULL,
	"entry_at" timestamp with time zone NOT NULL,
	"indexed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "search_documents_kind_check" CHECK ("search_documents"."kind" in ('published', 'working'))
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"values" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_singleton" CHECK ("settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "team_group_members" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	CONSTRAINT "team_group_members_group_id_member_id_pk" PRIMARY KEY("group_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "team_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_groups_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" "role" NOT NULL,
	"custom_role" text,
	"active" boolean DEFAULT true NOT NULL,
	"needs_role" boolean DEFAULT false NOT NULL,
	"last_login_at" timestamp with time zone,
	"locale" text,
	"appearance" jsonb,
	"pinned_pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_members_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "team_roles" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"grants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"module" text,
	"required" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"declared" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_member_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module" text NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_token_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"method" text NOT NULL,
	"route" text NOT NULL,
	"status" smallint NOT NULL,
	"duration_ms" integer NOT NULL,
	"client_key" text
);
--> statement-breakpoint
CREATE TABLE "api_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_member_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"kind" "api_token_kind" NOT NULL,
	"grants" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "team_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"member_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "team_link_kind" NOT NULL,
	"key" text NOT NULL,
	"member_id" uuid NOT NULL,
	"new_email" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_links_kind_key_key" UNIQUE("kind","key")
);
--> statement-breakpoint
CREATE TABLE "team_logins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"two_factor_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_logins_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "team_passkeys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"member_id" uuid NOT NULL,
	"credential_id" text NOT NULL,
	"counter" integer NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean NOT NULL,
	"transports" text,
	"created_at" timestamp with time zone DEFAULT now(),
	"aaguid" text
);
--> statement-breakpoint
CREATE TABLE "team_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"member_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "team_two_factors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"member_id" uuid NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "team_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"module" text NOT NULL,
	"event" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"response_status" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_id" uuid
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"events" jsonb NOT NULL,
	"send_drafts" boolean DEFAULT false NOT NULL,
	"description" text,
	"secret_sealed" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "module_switches" ADD CONSTRAINT "module_switches_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_settings" ADD CONSTRAINT "provider_settings_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_receipts" ADD CONSTRAINT "consent_receipts_configuration_id_consent_configurations_id_fk" FOREIGN KEY ("configuration_id") REFERENCES "public"."consent_configurations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_periods" ADD CONSTRAINT "retention_periods_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_credentials" ADD CONSTRAINT "account_credentials_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_logins" ADD CONSTRAINT "account_logins_id_accounts_id_fk" FOREIGN KEY ("id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_roles" ADD CONSTRAINT "account_roles_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_roles" ADD CONSTRAINT "account_roles_given_by_team_member_team_members_id_fk" FOREIGN KEY ("given_by_team_member") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_roles" ADD CONSTRAINT "account_roles_given_by_account_accounts_id_fk" FOREIGN KEY ("given_by_account") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sessions" ADD CONSTRAINT "account_sessions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_invites" ADD CONSTRAINT "organisation_invites_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_invites" ADD CONSTRAINT "organisation_invites_invited_by_account_accounts_id_fk" FOREIGN KEY ("invited_by_account") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_invites" ADD CONSTRAINT "organisation_invites_invited_by_team_member_team_members_id_fk" FOREIGN KEY ("invited_by_team_member") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_members" ADD CONSTRAINT "organisation_members_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_members" ADD CONSTRAINT "organisation_members_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_layouts" ADD CONSTRAINT "dashboard_layouts_owner_id_team_members_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_team_members_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_settings" ADD CONSTRAINT "backup_settings_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_secrets_copy" ADD CONSTRAINT "backup_secrets_copy_confirmed_by_team_members_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codes" ADD CONSTRAINT "codes_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fiscal_records" ADD CONSTRAINT "fiscal_records_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hold_claims" ADD CONSTRAINT "hold_claims_offer_hold_id_holds_id_fk" FOREIGN KEY ("offer_hold_id") REFERENCES "public"."holds"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing_list_subscriptions" ADD CONSTRAINT "mailing_list_subscriptions_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_settings" ADD CONSTRAINT "tax_settings_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_rates" ADD CONSTRAINT "vat_rates_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_deliveries" ADD CONSTRAINT "channel_deliveries_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_groups" ADD CONSTRAINT "entry_groups_group_id_team_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."team_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_trash" ADD CONSTRAINT "entry_trash_deleted_by_team_members_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "build_hook_deliveries" ADD CONSTRAINT "build_hook_deliveries_frontend_id_frontends_id_fk" FOREIGN KEY ("frontend_id") REFERENCES "public"."frontends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "build_hook_deliveries" ADD CONSTRAINT "build_hook_deliveries_requested_by_id_team_members_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_frontend_id_frontends_id_fk" FOREIGN KEY ("frontend_id") REFERENCES "public"."frontends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_shares" ADD CONSTRAINT "preview_shares_revoked_by_team_members_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purge_targets" ADD CONSTRAINT "purge_targets_frontend_id_frontends_id_fk" FOREIGN KEY ("frontend_id") REFERENCES "public"."frontends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alert_rules" ADD CONSTRAINT "security_alert_rules_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "error_log_hours" ADD CONSTRAINT "error_log_hours_group_id_error_log_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."error_log"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_deleted_by_team_members_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_locales" ADD CONSTRAINT "media_locales_parent_id_media_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance" ADD CONSTRAINT "maintenance_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_approvals" ADD CONSTRAINT "module_approvals_approved_by_team_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_package_pending" ADD CONSTRAINT "module_package_pending_uploaded_by_team_members_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_capabilities" ADD CONSTRAINT "module_capabilities_agreed_by_team_members_id_fk" FOREIGN KEY ("agreed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_setup" ADD CONSTRAINT "module_setup_finished_by_team_members_id_fk" FOREIGN KEY ("finished_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_backups" ADD CONSTRAINT "module_backups_created_by_team_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "modules" ADD CONSTRAINT "modules_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_oauth_grants" ADD CONSTRAINT "module_oauth_grants_connected_by_team_members_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_oauth_states" ADD CONSTRAINT "module_oauth_states_team_member_id_team_members_id_fk" FOREIGN KEY ("team_member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_outbound_limits" ADD CONSTRAINT "module_outbound_limits_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_restarts" ADD CONSTRAINT "instance_restarts_requested_by_team_members_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_packages" ADD CONSTRAINT "module_packages_approval_id_module_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."module_approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_packages" ADD CONSTRAINT "module_packages_installed_by_team_members_id_fk" FOREIGN KEY ("installed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_previous_packages" ADD CONSTRAINT "module_previous_packages_approval_id_module_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."module_approvals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_previous_packages" ADD CONSTRAINT "module_previous_packages_installed_by_team_members_id_fk" FOREIGN KEY ("installed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_staged_packages" ADD CONSTRAINT "module_staged_packages_staged_by_team_members_id_fk" FOREIGN KEY ("staged_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "untrusted_module_settings" ADD CONSTRAINT "untrusted_module_settings_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "untrusted_modules" ADD CONSTRAINT "untrusted_modules_installed_by_team_members_id_fk" FOREIGN KEY ("installed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_approved_by_team_members_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_team_members_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_group_members" ADD CONSTRAINT "team_group_members_group_id_team_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."team_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_group_members" ADD CONSTRAINT "team_group_members_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_custom_role_team_roles_key_fk" FOREIGN KEY ("custom_role") REFERENCES "public"."team_roles"("key") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "team_member_runs" ADD CONSTRAINT "team_member_runs_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_token_requests" ADD CONSTRAINT "api_token_requests_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_team_member_id_team_members_id_fk" FOREIGN KEY ("team_member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_credentials" ADD CONSTRAINT "team_credentials_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_links" ADD CONSTRAINT "team_links_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_logins" ADD CONSTRAINT "team_logins_id_team_members_id_fk" FOREIGN KEY ("id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_passkeys" ADD CONSTRAINT "team_passkeys_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_sessions" ADD CONSTRAINT "team_sessions_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_two_factors" ADD CONSTRAINT "team_two_factors_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_id_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_at_idx" ON "events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "events_name_at_idx" ON "events" USING btree ("name","at");--> statement-breakpoint
CREATE INDEX "personal_data_index_hash_idx" ON "personal_data_index" USING btree ("hash");--> statement-breakpoint
CREATE INDEX "idempotency_keys_created_at_idx" ON "idempotency_keys" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "queue_outbox_due_idx" ON "queue_outbox" USING btree ("run_at") WHERE "queue_outbox"."finished_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "queue_outbox_queue_key_idx" ON "queue_outbox" USING btree ("queue","key") WHERE "queue_outbox"."finished_at" is null and "queue_outbox"."key" is not null;--> statement-breakpoint
CREATE INDEX "queue_outbox_finished_at_idx" ON "queue_outbox" USING btree ("finished_at");--> statement-breakpoint
CREATE INDEX "queue_outbox_event_id_idx" ON "queue_outbox" USING btree ("event_id") WHERE "queue_outbox"."event_id" is not null;--> statement-breakpoint
CREATE INDEX "references_to_idx" ON "references" USING btree ("to_entity","to_id","state");--> statement-breakpoint
CREATE INDEX "references_from_idx" ON "references" USING btree ("from_entity","from_id");--> statement-breakpoint
CREATE INDEX "upgrade_history_ran_at_idx" ON "upgrade_history" USING btree ("ran_at");--> statement-breakpoint
CREATE INDEX "consent_configurations_live_idx" ON "consent_configurations" USING btree ("live_to");--> statement-breakpoint
CREATE INDEX "consent_receipts_receipt_idx" ON "consent_receipts" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "consent_receipts_account_idx" ON "consent_receipts" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "consent_receipts_created_idx" ON "consent_receipts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "account_credentials_account_id_idx" ON "account_credentials" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "account_roles_role_idx" ON "account_roles" USING btree ("role");--> statement-breakpoint
CREATE INDEX "account_sessions_account_id_idx" ON "account_sessions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "account_sessions_expires_at_idx" ON "account_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "account_verifications_identifier_idx" ON "account_verifications" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "organisation_invites_email_idx" ON "organisation_invites" USING btree ("email");--> statement-breakpoint
CREATE INDEX "organisation_members_account_id_idx" ON "organisation_members" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dashboard_layouts_owner_idx" ON "dashboard_layouts" USING btree ("owner_id") WHERE "dashboard_layouts"."owner_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "dashboard_layouts_default_idx" ON "dashboard_layouts" USING btree ((1)) WHERE "dashboard_layouts"."owner_id" is null;--> statement-breakpoint
CREATE INDEX "audit_log_created_at_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_log_actor_id_idx" ON "audit_log" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "audit_log_action_idx" ON "audit_log" USING btree ("action");--> statement-breakpoint
CREATE INDEX "audit_log_target_idx" ON "audit_log" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "backup_runs_kind_started_idx" ON "backup_runs" USING btree ("kind","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "codes_owner_purpose_hash_idx" ON "codes" USING btree ("owner","purpose","hash");--> statement-breakpoint
CREATE INDEX "codes_owner_purpose_subject_idx" ON "codes" USING btree ("owner","purpose","subject");--> statement-breakpoint
CREATE INDEX "codes_expires_at_idx" ON "codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "codes_contact_id_idx" ON "codes" USING btree ("contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_records_number_idx" ON "fiscal_records" USING btree ("owner","series","number");--> statement-breakpoint
CREATE INDEX "fiscal_records_kept_until_idx" ON "fiscal_records" USING btree ("kept_until");--> statement-breakpoint
CREATE INDEX "fiscal_records_contact_id_idx" ON "fiscal_records" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "hold_claims_line_idx" ON "hold_claims" USING btree ("owner","resource","status","created_at");--> statement-breakpoint
CREATE INDEX "hold_claims_group_idx" ON "hold_claims" USING btree ("owner","group");--> statement-breakpoint
CREATE INDEX "holds_resource_idx" ON "holds" USING btree ("owner","resource","status");--> statement-breakpoint
CREATE INDEX "holds_group_idx" ON "holds" USING btree ("owner","group");--> statement-breakpoint
CREATE INDEX "holds_during_idx" ON "holds" USING gist ("during");--> statement-breakpoint
CREATE INDEX "holds_expiring_idx" ON "holds" USING btree ("expires_at") WHERE "holds"."status" = 'held';--> statement-breakpoint
CREATE INDEX "holds_holders_idx" ON "holds" USING gin ("holders");--> statement-breakpoint
CREATE UNIQUE INDEX "locations_one_main_idx" ON "locations" USING btree ("main") WHERE "locations"."main";--> statement-breakpoint
CREATE UNIQUE INDEX "mailing_list_subscriptions_list_contact_idx" ON "mailing_list_subscriptions" USING btree ("module","list","contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mailing_list_subscriptions_unsubscribe_token_idx" ON "mailing_list_subscriptions" USING btree ("unsubscribe_token");--> statement-breakpoint
CREATE INDEX "mailing_list_subscriptions_confirm_token_idx" ON "mailing_list_subscriptions" USING btree ("confirm_token_hash");--> statement-breakpoint
CREATE INDEX "mailing_list_subscriptions_contact_idx" ON "mailing_list_subscriptions" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "terms_acceptances_contact_idx" ON "terms_acceptances" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "terms_acceptances_subject_idx" ON "terms_acceptances" USING btree ("owner","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "terms_acceptances_accepted_idx" ON "terms_acceptances" USING btree ("accepted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "time_rules_owner_key_idx" ON "time_rules" USING btree ("owner","key");--> statement-breakpoint
CREATE INDEX "channel_deliveries_channel_idx" ON "channel_deliveries" USING btree ("channel_id","created_at");--> statement-breakpoint
CREATE INDEX "channel_deliveries_module_status_idx" ON "channel_deliveries" USING btree ("module","status");--> statement-breakpoint
CREATE INDEX "contacts_account_id_idx" ON "contacts" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "contacts_created_at_idx" ON "contacts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "entry_groups_group_id_idx" ON "entry_groups" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "entry_trash_deleted_at_idx" ON "entry_trash" USING btree ("deleted_at");--> statement-breakpoint
CREATE INDEX "public_paths_path_idx" ON "public_paths" USING btree ("path");--> statement-breakpoint
CREATE INDEX "build_hook_deliveries_frontend_idx" ON "build_hook_deliveries" USING btree ("frontend_id","created_at");--> statement-breakpoint
CREATE INDEX "build_hook_deliveries_module_idx" ON "build_hook_deliveries" USING btree ("module","created_at");--> statement-breakpoint
CREATE INDEX "build_hook_deliveries_status_created_at_idx" ON "build_hook_deliveries" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "preview_shares_entry_idx" ON "preview_shares" USING btree ("collection","entry_id");--> statement-breakpoint
CREATE INDEX "preview_shares_set_idx" ON "preview_shares" USING btree ("module","subject");--> statement-breakpoint
CREATE INDEX "email_log_created_at_idx" ON "email_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "email_log_provider_message_id_idx" ON "email_log" USING btree ("provider_message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "email_suppressions_address_idx" ON "email_suppressions" USING btree ("address");--> statement-breakpoint
CREATE INDEX "email_suppressions_last_at_idx" ON "email_suppressions" USING btree ("last_at");--> statement-breakpoint
CREATE INDEX "error_log_last_seen_at_idx" ON "error_log" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "error_log_first_seen_at_idx" ON "error_log" USING btree ("first_seen_at");--> statement-breakpoint
CREATE INDEX "error_log_hours_hour_idx" ON "error_log_hours" USING btree ("hour");--> statement-breakpoint
CREATE INDEX "module_refusals_hour_idx" ON "module_refusals" USING btree ("hour");--> statement-breakpoint
CREATE INDEX "permission_refusals_hour_idx" ON "permission_refusals" USING btree ("hour");--> statement-breakpoint
CREATE INDEX "security_alerts_rule_idx" ON "security_alerts" USING btree ("rule","first_at");--> statement-breakpoint
CREATE INDEX "security_alerts_last_at_idx" ON "security_alerts" USING btree ("last_at");--> statement-breakpoint
CREATE INDEX "module_files_module_created_at_idx" ON "module_files" USING btree ("module","created_at");--> statement-breakpoint
CREATE INDEX "module_kv_account_id_idx" ON "module_kv" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "media_created_at_idx" ON "media" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "media_mime_idx" ON "media" USING btree ("mime");--> statement-breakpoint
CREATE INDEX "media_deleted_at_idx" ON "media" USING btree ("deleted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "media_locales_parent_locale_unique" ON "media_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "notifications_due_idx" ON "notifications" USING btree ("send_at") WHERE "notifications"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient");--> statement-breakpoint
CREATE INDEX "module_approvals_name_idx" ON "module_approvals" USING btree ("name");--> statement-breakpoint
CREATE INDEX "module_approvals_hash_idx" ON "module_approvals" USING btree ("hash");--> statement-breakpoint
CREATE INDEX "module_backups_created_at_idx" ON "module_backups" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "module_oauth_grants_account_idx" ON "module_oauth_grants" USING btree ("module","provider","account");--> statement-breakpoint
CREATE INDEX "module_oauth_states_expires_at_idx" ON "module_oauth_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "module_process_status_updated_at_idx" ON "module_process_status" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "search_documents_entry_idx" ON "search_documents" USING btree ("collection","entry_id","language","kind");--> statement-breakpoint
CREATE INDEX "search_documents_vector_idx" ON "search_documents" USING gin ("vector");--> statement-breakpoint
CREATE INDEX "team_group_members_member_id_idx" ON "team_group_members" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "team_member_runs_member_id_idx" ON "team_member_runs" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "api_token_requests_token_id_at_idx" ON "api_token_requests" USING btree ("token_id","at");--> statement-breakpoint
CREATE INDEX "api_token_requests_at_idx" ON "api_token_requests" USING btree ("at");--> statement-breakpoint
CREATE INDEX "api_tokens_team_member_id_idx" ON "api_tokens" USING btree ("team_member_id");--> statement-breakpoint
CREATE INDEX "team_credentials_member_id_idx" ON "team_credentials" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "team_links_member_id_idx" ON "team_links" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "team_links_expires_at_idx" ON "team_links" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "team_passkeys_member_id_idx" ON "team_passkeys" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "team_passkeys_credential_id_idx" ON "team_passkeys" USING btree ("credential_id");--> statement-breakpoint
CREATE INDEX "team_sessions_member_id_idx" ON "team_sessions" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "team_sessions_expires_at_idx" ON "team_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "team_two_factors_member_id_idx" ON "team_two_factors" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "team_two_factors_secret_idx" ON "team_two_factors" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "team_verifications_identifier_idx" ON "team_verifications" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_endpoint_idx" ON "webhook_deliveries" USING btree ("endpoint_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_module_status_idx" ON "webhook_deliveries" USING btree ("module","status");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_endpoint_event_idx" ON "webhook_deliveries" USING btree ("endpoint_id","event_id") WHERE "webhook_deliveries"."event_id" is not null;--> statement-breakpoint
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS unaccent;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'unaccent') THEN
    EXECUTE 'CREATE FUNCTION search_normalize(text) RETURNS text LANGUAGE sql STABLE AS $f$ SELECT unaccent($1) $f$';
  ELSE
    EXECUTE 'CREATE FUNCTION search_normalize(text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$ SELECT $1 $f$';
  END IF;
END
$$;
