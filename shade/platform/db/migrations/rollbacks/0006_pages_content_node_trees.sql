-- Rolls back 0006_pages_content_node_trees (decision 0058): every stored node tree in `pages.content` and
-- `pages_versions.content` becomes the block tree it was, so the previous image (which reads block trees) runs on the
-- database again, with every edit made since the update kept. Run by `rollBackMigration` (shade/platform/db/migrate.ts;
-- in the image `node console/roll-back.mjs 0006_pages_content_node_trees`), with the new image, before the previous
-- one starts; it removes 0006 from drizzle's history in the same transaction, so the next update applies it again.
--
-- Lossless, and checked: a node tree goes back only when it holds blocks only (component nodes with literal props and
-- the slot `children`, which is all the blocks field stores until platform step 7), and each row's block tree is
-- converted forward again and compared with the node tree it replaces. A row that is neither (or a block tree an
-- instance of the previous image wrote meanwhile, which stays as it is) stops it, and nothing changes.
CREATE OR REPLACE FUNCTION "shade_0006_down_node_to_block"(node jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  block jsonb;
  extra text;
BEGIN
  IF jsonb_typeof(node) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Rollback of 0006: a stored node is not an object: %', left(node::text, 200);
  END IF;
  SELECT key INTO extra FROM jsonb_object_keys(node) AS key WHERE key NOT IN ('id', 'type', 'component', 'variant', 'props', 'slots') LIMIT 1;
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback of 0006: node % has % (no block has it)', node->>'id', extra;
  END IF;
  IF node->>'type' IS DISTINCT FROM 'component' OR jsonb_typeof(node->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(node->'component') IS DISTINCT FROM 'string'
    OR jsonb_typeof(node->'props') IS DISTINCT FROM 'object' OR (node ? 'variant' AND jsonb_typeof(node->'variant') IS DISTINCT FROM 'string')
    OR (node ? 'slots' AND (jsonb_typeof(node->'slots') IS DISTINCT FROM 'object' OR jsonb_typeof(node->'slots'->'children') IS DISTINCT FROM 'array'
      OR EXISTS (SELECT 1 FROM jsonb_object_keys(node->'slots') AS slot WHERE slot <> 'children'))) THEN
    RAISE EXCEPTION 'Rollback of 0006: node % is not a block: %', node->>'id', left(node::text, 200);
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(node->'props') AS prop WHERE jsonb_typeof(prop.value) IS DISTINCT FROM 'object'
    OR prop.value->>'kind' IS DISTINCT FROM 'literal' OR NOT prop.value ? 'value' OR EXISTS (SELECT 1 FROM jsonb_object_keys(prop.value) AS key WHERE key NOT IN ('kind', 'value'))) THEN
    RAISE EXCEPTION 'Rollback of 0006: node % has a property that is not a literal value', node->>'id';
  END IF;
  block := jsonb_build_object(
    'id', node->'id',
    'type', node->'component',
    'props', (SELECT coalesce(jsonb_object_agg(prop.key, prop.value->'value'), '{}'::jsonb) FROM jsonb_each(node->'props') AS prop)
  );
  IF node ? 'variant' THEN
    block := block || jsonb_build_object('variant', node->'variant');
  END IF;
  IF node ? 'slots' THEN
    block := block || jsonb_build_object('children', (
      SELECT coalesce(jsonb_agg("shade_0006_down_node_to_block"(child.value) ORDER BY child.position), '[]'::jsonb)
      FROM jsonb_array_elements(node->'slots'->'children') WITH ORDINALITY AS child(value, position)
    ));
  END IF;
  RETURN block;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "shade_0006_down_block_to_node"(block jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  node jsonb;
BEGIN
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
      SELECT coalesce(jsonb_agg("shade_0006_down_block_to_node"(child.value) ORDER BY child.position), '[]'::jsonb)
      FROM jsonb_array_elements(block->'children') WITH ORDINALITY AS child(value, position)
    )));
  END IF;
  RETURN node;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "shade_0006_down"(tree jsonb, place text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  blocks jsonb;
BEGIN
  IF jsonb_typeof(tree) = 'array' THEN
    RETURN tree;
  END IF;
  IF jsonb_typeof(tree) IS DISTINCT FROM 'object' OR tree->'version' IS DISTINCT FROM '2'::jsonb OR jsonb_typeof(tree->'nodes') IS DISTINCT FROM 'array'
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(tree) AS key WHERE key NOT IN ('version', 'nodes')) THEN
    RAISE EXCEPTION 'Rollback of 0006: % is not a node tree of version 2: %; nothing was changed', place, left(tree::text, 200);
  END IF;
  SELECT coalesce(jsonb_agg("shade_0006_down_node_to_block"(node.value) ORDER BY node.position), '[]'::jsonb) INTO blocks
  FROM jsonb_array_elements(tree->'nodes') WITH ORDINALITY AS node(value, position);
  IF jsonb_build_object('version', 2, 'nodes', (
    SELECT coalesce(jsonb_agg("shade_0006_down_block_to_node"(block.value) ORDER BY block.position), '[]'::jsonb)
    FROM jsonb_array_elements(blocks) WITH ORDINALITY AS block(value, position)
  )) IS DISTINCT FROM tree THEN
    RAISE EXCEPTION 'Rollback of 0006: % does not convert back without loss; nothing was changed', place;
  END IF;
  RETURN blocks;
END
$$;--> statement-breakpoint
UPDATE "pages" SET "content" = "shade_0006_down"("content", 'pages ' || "id"::text) WHERE jsonb_typeof("content") IS DISTINCT FROM 'array';--> statement-breakpoint
UPDATE "pages_versions" SET "content" = "shade_0006_down"("content", 'pages_versions ' || "id"::text) WHERE jsonb_typeof("content") IS DISTINCT FROM 'array';--> statement-breakpoint
ALTER TABLE "pages" ALTER COLUMN "content" SET DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "pages_versions" ALTER COLUMN "content" SET DEFAULT '[]'::jsonb;--> statement-breakpoint
DROP FUNCTION "shade_0006_down"(jsonb, text);--> statement-breakpoint
DROP FUNCTION "shade_0006_down_block_to_node"(jsonb);--> statement-breakpoint
DROP FUNCTION "shade_0006_down_node_to_block"(jsonb);
