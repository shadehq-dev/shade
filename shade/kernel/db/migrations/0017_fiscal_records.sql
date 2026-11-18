-- The business layer's fiscal records (decision 0055 point 7.9, batch EB5, 18 November 2026): `fiscal_records`, the
-- documents the law keeps (an owner's numbered invoice or credit invoice, its body and SHA-256, its contact), each
-- with the date it is kept until.
CREATE TABLE "fiscal_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"series" text NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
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
ALTER TABLE "fiscal_records" ADD CONSTRAINT "fiscal_records_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_records_number_idx" ON "fiscal_records" USING btree ("owner","series","number");--> statement-breakpoint
CREATE INDEX "fiscal_records_kept_until_idx" ON "fiscal_records" USING btree ("kept_until");--> statement-breakpoint
CREATE INDEX "fiscal_records_contact_id_idx" ON "fiscal_records" USING btree ("contact_id");