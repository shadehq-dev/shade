-- The plugins an admin connects to a form, and what each was sent of a submission (decision 0055, platform plan
-- step 3): a plugin receives the submissions of the forms connected to it. New tables; nothing stored changes.
CREATE TABLE "form_plugin_connections" (
	"form_id" uuid NOT NULL,
	"plugin" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_plugin_connections_form_id_plugin_pk" PRIMARY KEY("form_id","plugin")
);
--> statement-breakpoint
CREATE TABLE "form_submission_deliveries" (
	"submission_id" uuid NOT NULL,
	"plugin" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_submission_deliveries_submission_id_plugin_pk" PRIMARY KEY("submission_id","plugin")
);
--> statement-breakpoint
ALTER TABLE "form_plugin_connections" ADD CONSTRAINT "form_plugin_connections_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission_deliveries" ADD CONSTRAINT "form_submission_deliveries_submission_id_form_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submissions"("id") ON DELETE cascade ON UPDATE no action;