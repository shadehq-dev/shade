import * as z from 'zod'
import type { FieldDescriptor } from '../descriptor.ts'
import { REQUIRED, type BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface RepeaterField<N extends string = string> extends BaseField<N> {
  kind: 'repeater'
  /** Fields of one item. In collections each item is a row in a child table. */
  fields: readonly FieldDescriptor[]
  min?: number
  max?: number
  /** Name of the item field used as the collapsed item's title in the editor. */
  itemLabel?: string
  /** Button text, e.g. "Add question". */
  addLabel?: string
}

export const repeaterField: SharedFieldType<RepeaterField> = {
  kind: 'repeater',
  component: 'FieldRepeater',
  nested: field => ({ fields: field.fields, table: 'child' }),
  schema: (field, { mode, required, item }) => {
    let items = z.array(item(field.fields))
    if (field.max !== undefined) items = items.max(field.max)
    if (mode === 'publish' && field.min !== undefined) items = items.min(field.min)
    if (required) items = items.refine(values => values.length >= Math.max(1, field.min ?? 1), REQUIRED)
    return { value: items, list: true }
  },
  plan: (field, { child, fields }) => fields(child('repeater'), field.fields, []),
  emptyValue: () => [],
  cell: (_field, value, t) => t('entries.values.items', (value as unknown[]).length)
}
