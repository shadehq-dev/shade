-- The references index (RS5f, 16 December 2026; decision 0008 point 9 as amended): the `references` table, one row per reference a stored value holds (from entity, from id, field path, to entity, to id, whose copy), written in the write's own transaction and filled once by the `core:references-index` data migration, so "who uses this?" is a lookup instead of a scan of every collection.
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
CREATE INDEX "references_to_idx" ON "references" USING btree ("to_entity","to_id","state");--> statement-breakpoint
CREATE INDEX "references_from_idx" ON "references" USING btree ("from_entity","from_id");
