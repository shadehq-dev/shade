import * as z from 'zod'
import type { BaseField } from '../base.ts'
import type { SharedFieldType } from '../types.ts'

export interface ToggleField<N extends string = string> extends BaseField<N> {
  kind: 'toggle'
}

export const toggleField: SharedFieldType<ToggleField> = {
  kind: 'toggle',
  component: 'FieldToggle',
  scalar: true,
  // Never null: a toggle is false until switched on.
  schema: (field, { presence }) => ({ complete: presence(z.boolean(), typeof field.defaultValue === 'boolean' ? field.defaultValue : false) }),
  plan: (_field, { scalar }) => scalar({ kind: 'boolean' }, { notNull: true, default: 'false' }),
  emptyValue: () => false,
  cell: (_field, value, t) => value ? t('entries.values.yes') : t('entries.values.no')
}
