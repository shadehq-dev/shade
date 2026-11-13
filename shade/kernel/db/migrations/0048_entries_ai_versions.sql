-- The versions an AI account wrote, recorded when they are saved: what counts as an AI change no longer depends on its
-- author's role today (codebase review phase 2, F8). Starts empty: nothing is live yet.
CREATE TABLE "entry_ai_versions" (
	"collection" text NOT NULL,
	"version_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entry_ai_versions_collection_version_id_pk" PRIMARY KEY("collection","version_id")
);
