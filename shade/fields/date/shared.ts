import * as z from 'zod'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface DateField<N extends string = string> extends BaseField<N> {
  kind: 'date'
  /** Date and time (`timestamptz`) or date only (`date`). Default false. */
  time?: boolean
}

export const dateField: SharedFieldType<DateField> = {
  kind: 'date',
  component: 'FieldDate',
  scalar: true,
  schema: field => ({ value: field.time ? z.iso.datetime({ offset: true }) : z.iso.date() }),
  plan: (field, { scalar }) => scalar(field.time ? { kind: 'timestamptz' } : { kind: 'date' }),
  emptyValue: () => null,
  cell: (field, value) => field.time ? new Date(String(value)).toLocaleString() : new Date(`${value}T00:00:00`).toLocaleDateString()
}
