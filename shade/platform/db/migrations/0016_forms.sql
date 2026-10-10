CREATE TABLE "forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text,
	"submit_label" text,
	"success_message" text,
	"notify" text,
	"status" "entry_status" DEFAULT 'draft' NOT NULL,
	"latest_version_id" uuid,
	"published_version_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "forms_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"type" text,
	"required" boolean DEFAULT false NOT NULL,
	"options" text,
	"help" text,
	CONSTRAINT "forms_fields_type_check" CHECK ("forms_fields"."type" in ('text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'checkbox'))
);
--> statement-breakpoint
CREATE TABLE "forms_fields_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"options" text,
	"help" text
);
--> statement-breakpoint
CREATE TABLE "forms_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"submit_label" text,
	"success_message" text
);
--> statement-breakpoint
CREATE TABLE "forms_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_note" text,
	"version_author_id" uuid,
	"version_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"submit_label" text,
	"success_message" text,
	"notify" text
);
--> statement-breakpoint
CREATE TABLE "forms_versions_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" integer NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"type" text,
	"required" boolean DEFAULT false NOT NULL,
	"options" text,
	"help" text
);
--> statement-breakpoint
CREATE TABLE "forms_versions_fields_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"label" text,
	"options" text,
	"help" text
);
--> statement-breakpoint
CREATE TABLE "forms_versions_locales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" text NOT NULL,
	"parent_id" uuid NOT NULL,
	"title" text,
	"submit_label" text,
	"success_message" text
);
--> statement-breakpoint
CREATE TABLE "form_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"page_id" uuid,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "forms" ADD CONSTRAINT "forms_latest_version_id_forms_versions_id_fk" FOREIGN KEY ("latest_version_id") REFERENCES "public"."forms_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms" ADD CONSTRAINT "forms_published_version_id_forms_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."forms_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms" ADD CONSTRAINT "forms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms" ADD CONSTRAINT "forms_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_fields" ADD CONSTRAINT "forms_fields_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_fields_locales" ADD CONSTRAINT "forms_fields_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_locales" ADD CONSTRAINT "forms_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_versions" ADD CONSTRAINT "forms_versions_version_author_id_users_id_fk" FOREIGN KEY ("version_author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_versions" ADD CONSTRAINT "forms_versions_parent_id_forms_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_versions_fields" ADD CONSTRAINT "forms_versions_fields_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_versions_fields_locales" ADD CONSTRAINT "forms_versions_fields_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_versions_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forms_versions_locales" ADD CONSTRAINT "forms_versions_locales_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."forms_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forms_status_idx" ON "forms" USING btree ("status");--> statement-breakpoint
CREATE INDEX "forms_updated_at_idx" ON "forms" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "forms_fields_parent_idx" ON "forms_fields" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_fields_locales_parent_locale_unique" ON "forms_fields_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_locales_parent_locale_unique" ON "forms_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "forms_versions_parent_idx" ON "forms_versions" USING btree ("parent_id","version_created_at");--> statement-breakpoint
CREATE INDEX "forms_versions_fields_parent_idx" ON "forms_versions_fields" USING btree ("parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_versions_fields_locales_parent_locale_unique" ON "forms_versions_fields_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "forms_versions_locales_parent_locale_unique" ON "forms_versions_locales" USING btree ("parent_id","locale");--> statement-breakpoint
CREATE INDEX "form_submissions_form_created_idx" ON "form_submissions" USING btree ("form_id","created_at");