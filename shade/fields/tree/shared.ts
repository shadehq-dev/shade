import { emptyTree, SCHEMA_VERSION } from '@shadestack/tree'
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
