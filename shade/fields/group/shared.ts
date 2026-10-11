import type { FieldDescriptor } from '../../features/entries/shared/fields'
import type { BaseField } from '../base'
import type { SharedFieldType } from '../types'

export interface GroupField<N extends string = string> extends BaseField<N> {
  kind: 'group'
  /** Nested fields, stored as prefixed columns (`<group>_<field>`). */
  fields: readonly FieldDescriptor[]
}

export const groupField: SharedFieldType<GroupField> = {
  kind: 'group',
  component: 'FieldGroup',
  nested: field => ({ fields: field.fields, table: 'same' }),
  // A group is always an object; its members carry their own required-ness. A missing group is parsed as `{}`
  // (prefault), so its members' defaults apply and required members are still enforced when publishing.
  schema: (field, { mode, object }) => {
    const group = object(field.fields)
    return { complete: mode === 'patch' ? group.optional() : group.prefault({}) }
  },
  plan: (field, { fields }) => fields('this', field.fields, [field.name]),
  emptyValue: (field, emptyItem) => emptyItem(field.fields),
  cell: () => '…'
}
