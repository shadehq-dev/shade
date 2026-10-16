-- Links point at an entry of any collection with an address, without a foreign key to pages (cleanup step 4).
-- Step 2 of 3: the data, between adding the columns (0002) and dropping the old ones (0004).
-- 1. Link fields' columns: a page link (`<link>_kind = 'page'`, `<link>_page_id`) becomes an entry link of the pages
--    collection (`'entry'`, `<link>_collection = 'pages'`, `<link>_entry_id`). Every table that has the columns.
DO $$
DECLARE
  link record;
BEGIN
  FOR link IN
    SELECT c.table_name, left(c.column_name, length(c.column_name) - length('_page_id')) AS prefix
    FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.column_name LIKE '%\_page\_id'
      AND EXISTS (SELECT 1 FROM information_schema.columns e WHERE e.table_schema = c.table_schema AND e.table_name = c.table_name
        AND e.column_name = left(c.column_name, length(c.column_name) - length('_page_id')) || '_entry_id')
  LOOP
    EXECUTE format(
      'UPDATE %I SET %I = ''entry'', %I = ''pages'', %I = %I WHERE %I = ''page''',
      link.table_name, link.prefix || '_kind', link.prefix || '_collection', link.prefix || '_entry_id', link.prefix || '_page_id', link.prefix || '_kind'
    );
  END LOOP;
END $$;
--> statement-breakpoint
-- 2. Links inside JSON (block trees in `content`, block props, backups): `{ "kind": "page", "pageId": … }` becomes
--    `{ "kind": "entry", "collection": "pages", "id": … }`, keeping its anchor and new-tab setting.
CREATE OR REPLACE FUNCTION pg_temp.shade_entry_links(value jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  out jsonb;
  key text;
  child jsonb;
BEGIN
  IF jsonb_typeof(value) = 'array' THEN
    SELECT coalesce(jsonb_agg(pg_temp.shade_entry_links(element) ORDER BY position), '[]'::jsonb) INTO out
    FROM jsonb_array_elements(value) WITH ORDINALITY AS item(element, position);
    RETURN out;
  ELSIF jsonb_typeof(value) = 'object' THEN
    out := '{}'::jsonb;
    FOR key, child IN SELECT * FROM jsonb_each(value) LOOP
      out := out || jsonb_build_object(key, pg_temp.shade_entry_links(child));
    END LOOP;
    IF out ->> 'kind' = 'page' AND jsonb_typeof(out -> 'pageId') = 'string' THEN
      out := (out - 'kind' - 'pageId') || jsonb_build_object('kind', 'entry', 'collection', 'pages', 'id', out -> 'pageId');
    END IF;
    RETURN out;
  END IF;
  RETURN value;
END $$;
--> statement-breakpoint
DO $$
DECLARE
  holder record;
BEGIN
  FOR holder IN
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND data_type = 'jsonb'
  LOOP
    EXECUTE format(
      'UPDATE %I SET %I = pg_temp.shade_entry_links(%I) WHERE %I @? ''$.** ? (@.kind == "page" && exists(@.pageId))''',
      holder.table_name, holder.column_name, holder.column_name, holder.column_name
    );
  END LOOP;
END $$;
