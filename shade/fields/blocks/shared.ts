import { BlockTree } from '../../blocks/types'
import { REQUIRED, type BaseField } from '../base'
import type { SharedFieldType } from '../types'

export interface BlocksField<N extends string = string> extends BaseField<N> {
  kind: 'blocks'
  /** Block types allowed at the top level of this field. Default: every registered type. */
  allowed?: readonly string[]
}

export const blocksField: SharedFieldType<BlocksField> = {
  kind: 'blocks',
  component: 'FieldBlocks',
  translatable: true,
  // Structure only; the service runs `validateBlockTree`, which needs the block registry.
  schema: (_field, { required }) => ({ value: required ? BlockTree.min(1, REQUIRED) : BlockTree, list: true }),
  plan: (_field, { name, fieldPath, column }) => column({ name, fieldPath, type: { kind: 'jsonb', tsType: 'BlockTree' }, notNull: true, default: `'[]'::jsonb` }),
  validate: (field, { label, problems, blockTypes }) => {
    for (const type of blockTypes ? field.allowed ?? [] : []) {
      if (!blockTypes!.has(type)) problems.push(`${label}: unknown block type "${type}"`)
    }
  },
  emptyValue: () => [],
  cell: () => '…'
}
