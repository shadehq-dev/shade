import { emptyTree, migrateTree, SCHEMA_VERSION, type NodeTree } from '@shadestack/tree'
import * as z from 'zod'
import { REQUIRED, type BaseField } from '../base'
import type { SharedFieldType } from '../types'

/**
 * A node tree of HTML elements and text (decision 0014), built in the website editor (editor plan C3): the field a
 * website page's content is. Its text holds every language itself (`{ [language]: string }`), so the field is one
 * value, never stored per language.
 */
export interface TreeField<N extends string = string> extends BaseField<N> {
  kind: 'tree'
}

/** A tree field's value as it arrives: shape only; the service runs `validateTree` with the site's languages. */
const TreeValue = z.looseObject({ version: z.number().int(), nodes: z.array(z.unknown()) })

export const treeField: SharedFieldType<TreeField> = {
  kind: 'tree',
  component: 'FieldTree',
  schema: (field, { required, presence }) => ({
    complete: presence(required ? TreeValue.refine(value => value.nodes.length > 0, REQUIRED) : TreeValue, field.defaultValue ?? emptyTree())
  }),
  plan: (_field, { name, fieldPath, column }) => column({ name, fieldPath, type: { kind: 'jsonb', tsType: 'NodeTree' }, notNull: true, default: `'{"version":${SCHEMA_VERSION},"nodes":[]}'::jsonb` }),
  emptyValue: () => emptyTree(),
  cell: () => '…'
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Whether a value is a stored node tree (`{ version, nodes }`). */
export function isNodeTree(value: unknown): value is NodeTree {
  return isRecord(value) && typeof value.version === 'number' && Array.isArray(value.nodes)
}

/** A tree with no nodes: a tree field's empty value. */
export const emptyNodeTree = (): NodeTree => ({ version: SCHEMA_VERSION, nodes: [] })

/**
 * A tree field's value as a node tree, whatever is stored: a tree of an older schema version migrated (one that can't
 * be stays as it is, and the gate refuses it on the next save), and anything else (nothing, a value that isn't a
 * tree) as an empty one. Never checks the content: `validateTree` does that on save.
 */
export function asNodeTree(value: unknown): NodeTree {
  if (!isNodeTree(value)) return emptyNodeTree()
  if ((value as { version: number }).version === SCHEMA_VERSION) return value
  const migrated = migrateTree(value)
  return (migrated.ok ? migrated.tree : value) as NodeTree
}
