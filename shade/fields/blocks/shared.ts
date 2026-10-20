import { SCHEMA_VERSION } from '@shadestack/tree'
import * as z from 'zod'
import { emptyNodeTree } from './nodes'
import { REQUIRED, type BaseField } from '../base'
import type { SharedFieldType } from '../types'

export interface BlocksField<N extends string = string> extends BaseField<N> {
  kind: 'blocks'
  /** Block types allowed at the top level of this field. Default: every registered type. */
  allowed?: readonly string[]
}

/**
 * A blocks field's value as it arrives: a node tree (`{ version, nodes }`, decision 0058), or an old block tree (a
 * list), which the service converts. Shape only; the service runs `validateBlocksValue`, which needs the block registry.
 */
const BlocksValue = z.union([
  z.array(z.unknown()).max(500),
  z.looseObject({ version: z.number().int(), nodes: z.array(z.unknown()) })
])

const hasContent = (value: z.infer<typeof BlocksValue>) => (Array.isArray(value) ? value : value.nodes).length > 0

export const blocksField: SharedFieldType<BlocksField> = {
  kind: 'blocks',
  component: 'FieldBlocks',
  translatable: true,
  schema: (field, { required, presence }) => ({
    complete: presence(required ? BlocksValue.refine(hasContent, REQUIRED) : BlocksValue, field.defaultValue ?? emptyNodeTree())
  }),
  plan: (_field, { name, fieldPath, column }) => column({ name, fieldPath, type: { kind: 'jsonb', tsType: 'NodeTree' }, notNull: true, default: `'{"version":${SCHEMA_VERSION},"nodes":[]}'::jsonb` }),
  validate: (field, { label, problems, blockTypes }) => {
    for (const type of blockTypes ? field.allowed ?? [] : []) {
      if (!blockTypes!.has(type)) problems.push(`${label}: unknown block type "${type}"`)
    }
  },
  emptyValue: () => emptyNodeTree(),
  cell: () => '…'
}
