-- Codes and signed links (decision 0055 point 7.8, batch EB3, 18 November 2026): a secret bound to an owner, a purpose and
-- a subject, expiring, redeemed under a use limit; only a keyed hash is kept. A frontend may declare its page for links
-- (`frontends.links_path`).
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
ALTER TABLE "codes" ADD CONSTRAINT "codes_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "codes_owner_purpose_hash_idx" ON "codes" USING btree ("owner","purpose","hash");--> statement-breakpoint
CREATE INDEX "codes_owner_purpose_subject_idx" ON "codes" USING btree ("owner","purpose","subject");--> statement-breakpoint
CREATE INDEX "codes_expires_at_idx" ON "codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "codes_contact_id_idx" ON "codes" USING btree ("contact_id");
--> statement-breakpoint
ALTER TABLE "frontends" ADD COLUMN "links_path" text;