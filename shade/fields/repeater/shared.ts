import * as z from 'zod'
import type { FieldDescriptor } from '../descriptor.ts'
import { REQUIRED, type BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface RepeaterField<N extends string = string> extends BaseField<N> {
  kind: 'repeater'
  /** Fields of one item. In collections each item is a row in a child table. */
  fields: readonly FieldDescriptor[]
  min?: number
  /** Most items; the default `DEFAULT_REPEATER_MAX` when unset (RS5i). */
  max?: number
  /** Name of the item field used as the collapsed item's title in the editor. */
  itemLabel?: string
  /** Button text, e.g. "Add question". */
  addLabel?: string
}

/** The item limit a repeater gets when it declares no `max` (RS5i): each item is a child-table row, so unbounded was a write of any size (the evaluation's item; relation caps at 1,000, emails at 100). */
export const DEFAULT_REPEATER_MAX = 200

export const repeaterField: SharedFieldType<RepeaterField> = {
  kind: 'repeater',
  component: 'FieldRepeater',
  nested: field => ({ fields: field.fields, table: 'child' }),
  schema: (field, { mode, required, item }) => {
    let items = z.array(item(field.fields))
    // A default item limit (RS5i, the evaluation's item): each item is a child-table row and a form component, so an
    // unbounded list let one write write thousands of rows in one request. Collections may still set `max` lower.
    items = items.max(field.max ?? DEFAULT_REPEATER_MAX)
    if (mode === 'publish' && field.min !== undefined) items = items.min(field.min)
    if (required) items = items.refine(values => values.length >= Math.max(1, field.min ?? 1), REQUIRED)
    return { value: items, list: true }
  },
  plan: (field, { child, fields }) => fields(child('repeater'), field.fields, []),
  emptyValue: () => [],
  cell: (_field, value, t) => t('entries.values.items', (value as unknown[]).length)
}
