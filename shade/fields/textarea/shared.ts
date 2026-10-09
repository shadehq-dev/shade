import type { BaseField } from '../base'
import { textLike, textSchema } from '../text/shared'
import type { SharedFieldType } from '../types'

export interface TextareaField<N extends string = string> extends BaseField<N> {
  kind: 'textarea'
  placeholder?: string
  maxLength?: number
  rows?: number
}

export const textareaField: SharedFieldType<TextareaField> = {
  kind: 'textarea',
  component: 'FieldTextarea',
  ...textLike,
  translatable: true,
  schema: (field, { required }) => ({ value: textSchema(field, required) }),
  emptyValue: () => ''
}
