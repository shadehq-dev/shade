import * as z from 'zod'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface SelectOption<V extends string = string> {
  label: string
  value: V
}

export interface SelectField<N extends string = string> extends BaseField<N> {
  kind: 'select'
  options: readonly SelectOption[]
}

export const selectField: SharedFieldType<SelectField> = {
  kind: 'select',
  component: 'FieldSelect',
  scalar: true,
  schema: field => ({ value: z.enum(field.options.map(option => option.value) as [string, ...string[]]) }),
  plan: (field, { scalar, onMain }) => scalar({ kind: 'text' }, onMain ? { allowedValues: field.options.map(option => option.value) } : {}),
  emptyValue: () => null,
  cell: (field, value) => field.options.find(option => option.value === value)?.label ?? String(value)
}
