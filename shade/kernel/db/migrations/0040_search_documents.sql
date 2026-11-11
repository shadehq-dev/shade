-- Adds search_documents, the full-text search index (decision 0036): one row per entry, language and kind (published or working), with a weighted tsvector and a GIN index. Derived data, built again from the entries at any time. Adds search_normalize(text), which removes accents with the unaccent extension where the database allows it (decision 0036, answered 11 November 2026) and leaves the text as it is where it does not.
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
CREATE UNIQUE INDEX "search_documents_entry_idx" ON "search_documents" USING btree ("collection","entry_id","language","kind");--> statement-breakpoint
CREATE INDEX "search_documents_vector_idx" ON "search_documents" USING gin ("vector");--> statement-breakpoint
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
