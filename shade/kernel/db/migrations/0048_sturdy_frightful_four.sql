-- The personal-data index (RS5g, 16 December 2026; decision 0019's question 3: keyed hashes, never the values): the `personal_data_index` table, one row per personal field value — a keyed hash of the normalised value (HMAC with the instance secret, through the vault), its kind, entity, id, whose copy and field path — written in the write's own transaction and filled once by the `core:personal-data-index` data migration (rebuilt the same way on `rotate-secrets`), so privacy's look-up and erasure of one address is a lookup on `hash` instead of a scan of every collection.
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
CREATE INDEX "personal_data_index_hash_idx" ON "personal_data_index" USING btree ("hash");