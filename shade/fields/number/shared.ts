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

/** The digits of a number field's `numeric` column in all: `numeric(15, decimals)` (the collections' generator). */
export const NUMERIC_PRECISION = 15

/**
 * What a number field's column holds: an `integer` (int4) without decimals (money's cents too), else
 * `numeric(15, decimals)`. Postgres refuses anything beyond it, so values and `where` filters stay inside.
 */
export function columnRange(decimals?: number): { min: number, max: number } {
  if (!decimals) return { min: -2_147_483_648, max: 2_147_483_647 }
  const max = 10 ** (NUMERIC_PRECISION - decimals) - 10 ** -decimals
  return { min: -max, max }
}

export const numberField: SharedFieldType<NumberField> = {
  kind: 'number',
  component: 'FieldNumber',
  scalar: true,
  schema: (field) => {
    const range = columnRange(field.decimals)
    let schema = z.number().min(range.min).max(range.max)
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
