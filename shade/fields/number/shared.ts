import * as z from 'zod'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface NumberField<N extends string = string> extends BaseField<N> {
  kind: 'number'
  min?: number
  max?: number
  step?: number
  /** Collections: `integer` column (default) or `numeric` with this many decimals (money: use integer cents). */
  decimals?: number
}

export const numberField: SharedFieldType<NumberField> = {
  kind: 'number',
  component: 'FieldNumber',
  scalar: true,
  schema: (field) => {
    let schema = z.number()
    if (!field.decimals) schema = schema.int()
    else schema = schema.refine(value => Number.isInteger(Math.round(value * 10 ** field.decimals! * 1e6) / 1e6), `At most ${field.decimals} decimals`)
    if (field.min !== undefined) schema = schema.min(field.min)
    if (field.max !== undefined) schema = schema.max(field.max)
    return { value: schema }
  },
  plan: (field, { scalar }) => scalar(field.decimals ? { kind: 'numeric', scale: field.decimals } : { kind: 'integer' }),
  emptyValue: () => null,
  cell: (_field, value) => Number(value).toLocaleString()
}
