-- The blocks field stores node trees (decision 0058, platform plan step 6): every stored block tree becomes the node
-- tree @shadecms/tree defines, `{ "version": 2, "nodes": [...] }`, each block a component node naming its block type
-- with its props as literal values and its child blocks in the slot `children` (shade/fields/blocks/nodes.ts):
--   { id, type, variant?, props, children? }
--   → { id, type: 'component', component: type, variant?, props: { <name>: { kind: 'literal', value } }, slots?: { children } }
-- Where blocks are stored: `pages.content` (the working copies) and `pages_versions.content` (every version: drafts,
-- published versions, the versions reviews, releases, schedules and AI changes point at; they keep no copies of their
-- own). The text of other languages (`pages_locales`, `pages_versions_locales`) is by block id and stays as it is:
-- the ids are kept. A plugin's table with a blocks field is converted when read (`fromColumns`) and saved converted.
--
-- Lossless, and checked: the old value of every converted row is kept aside, and after the conversion each stored
-- node tree is read back as a block tree (the inverse, shade/fields/blocks/nodes.ts `toBlockTree`) and compared with
-- it. A value that doesn't read back as it was (or that isn't a block tree: a block that isn't an object, a key no
-- block has) stops the migration, and the transaction leaves every row as it was.
ALTER TABLE "pages" ALTER COLUMN "content" SET DEFAULT '{"version":2,"nodes":[]}'::jsonb;--> statement-breakpoint
ALTER TABLE "pages_versions" ALTER COLUMN "content" SET DEFAULT '{"version":2,"nodes":[]}'::jsonb;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "shade_0006_block_to_node"(block jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  node jsonb;
  extra text;
BEGIN
  IF jsonb_typeof(block) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Migration 0006: a stored block is not an object: %', left(block::text, 200);
  END IF;
  SELECT key INTO extra FROM jsonb_object_keys(block) AS key WHERE key NOT IN ('id', 'type', 'variant', 'props', 'children') LIMIT 1;
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 0006: block % has a key no block has: %', block->>'id', extra;
  END IF;
  IF jsonb_typeof(block->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(block->'type') IS DISTINCT FROM 'string' OR jsonb_typeof(block->'props') IS DISTINCT FROM 'object'
    OR (block ? 'variant' AND jsonb_typeof(block->'variant') IS DISTINCT FROM 'string') OR (block ? 'children' AND jsonb_typeof(block->'children') IS DISTINCT FROM 'array') THEN
    RAISE EXCEPTION 'Migration 0006: a stored block does not have the block shape: %', left(block::text, 200);
  END IF;
  node := jsonb_build_object(
    'id', block->'id',
    'type', 'component',
    'component', block->'type',
    'props', (SELECT coalesce(jsonb_object_agg(prop.key, jsonb_build_object('kind', 'literal', 'value', prop.value)), '{}'::jsonb) FROM jsonb_each(block->'props') AS prop)
  );
  IF block ? 'variant' THEN
    node := node || jsonb_build_object('variant', block->'variant');
  END IF;
  IF block ? 'children' THEN
    node := node || jsonb_build_object('slots', jsonb_build_object('children', (
      SELECT coalesce(jsonb_agg("shade_0006_block_to_node"(child.value) ORDER BY child.position), '[]'::jsonb)
      FROM jsonb_array_elements(block->'children') WITH ORDINALITY AS child(value, position)
    )));
  END IF;
  RETURN node;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "shade_0006_node_to_block"(node jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  block jsonb;
BEGIN
  block := jsonb_build_object(
    'id', node->'id',
    'type', node->'component',
    'props', (SELECT coalesce(jsonb_object_agg(prop.key, prop.value->'value'), '{}'::jsonb) FROM jsonb_each(node->'props') AS prop WHERE prop.value->>'kind' = 'literal')
  );
  IF node ? 'variant' THEN
    block := block || jsonb_build_object('variant', node->'variant');
  END IF;
  IF node->'slots' ? 'children' THEN
    block := block || jsonb_build_object('children', (
      SELECT coalesce(jsonb_agg("shade_0006_node_to_block"(child.value) ORDER BY child.position), '[]'::jsonb)
      FROM jsonb_array_elements(node->'slots'->'children') WITH ORDINALITY AS child(value, position)
    ));
  END IF;
  RETURN block;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "shade_0006_to_node_tree"(tree jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('version', 2, 'nodes', (
    SELECT coalesce(jsonb_agg("shade_0006_block_to_node"(block.value) ORDER BY block.position), '[]'::jsonb)
    FROM jsonb_array_elements(tree) WITH ORDINALITY AS block(value, position)
  ))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "shade_0006_to_block_tree"(tree jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_agg("shade_0006_node_to_block"(node.value) ORDER BY node.position), '[]'::jsonb)
  FROM jsonb_array_elements(tree->'nodes') WITH ORDINALITY AS node(value, position)
$$;--> statement-breakpoint
CREATE TABLE "shade_0006_before" ("side" text NOT NULL, "id" text NOT NULL, "content" jsonb NOT NULL);--> statement-breakpoint
INSERT INTO "shade_0006_before" ("side", "id", "content")
  SELECT 'pages', "id"::text, "content" FROM "pages" WHERE jsonb_typeof("content") = 'array'
  UNION ALL
  SELECT 'pages_versions', "id"::text, "content" FROM "pages_versions" WHERE jsonb_typeof("content") = 'array';--> statement-breakpoint
UPDATE "pages" SET "content" = "shade_0006_to_node_tree"("content") WHERE jsonb_typeof("content") = 'array';--> statement-breakpoint
UPDATE "pages_versions" SET "content" = "shade_0006_to_node_tree"("content") WHERE jsonb_typeof("content") = 'array';--> statement-breakpoint
DO $$
DECLARE
  failed text;
BEGIN
  SELECT before."side" || ' ' || before."id" INTO failed
  FROM "shade_0006_before" AS before
  LEFT JOIN "pages" AS page ON before."side" = 'pages' AND page."id"::text = before."id"
  LEFT JOIN "pages_versions" AS version ON before."side" = 'pages_versions' AND version."id"::text = before."id"
  WHERE "shade_0006_to_block_tree"(coalesce(page."content", version."content")) IS DISTINCT FROM before."content"
  LIMIT 1;
  IF failed IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 0006: % does not read back as the block tree it stored; nothing was changed', failed;
  END IF;
END
$$;--> statement-breakpoint
DROP TABLE "shade_0006_before";--> statement-breakpoint
DROP FUNCTION "shade_0006_to_block_tree"(jsonb);--> statement-breakpoint
DROP FUNCTION "shade_0006_to_node_tree"(jsonb);--> statement-breakpoint
DROP FUNCTION "shade_0006_node_to_block"(jsonb);--> statement-breakpoint
DROP FUNCTION "shade_0006_block_to_node"(jsonb);
