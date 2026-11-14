-- Per-field translation state (decision 0005 point 7.1; shade-workspace: plans/kernel-additions-2026-11-14.md, KA14):
-- the translated fields of an entry that are out of date in a language. No row means up to date.
CREATE TABLE "entry_outdated_translations" (
	"collection" text NOT NULL,
	"entry_id" text NOT NULL,
	"locale" text NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "entry_outdated_translations_collection_entry_id_locale_path_pk" PRIMARY KEY("collection","entry_id","locale","path")
);
