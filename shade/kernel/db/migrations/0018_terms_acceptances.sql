-- The business layer's terms acceptance (decision 0055 point 7.11, batch EB6+EB7, 18 November 2026):
-- `terms_acceptances`, who accepted which version of which terms, for what, when, and the kind of sale.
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
ALTER TABLE "terms_acceptances" ADD CONSTRAINT "terms_acceptances_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "terms_acceptances_contact_idx" ON "terms_acceptances" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "terms_acceptances_subject_idx" ON "terms_acceptances" USING btree ("owner","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "terms_acceptances_accepted_idx" ON "terms_acceptances" USING btree ("accepted_at");