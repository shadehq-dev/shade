import type { BaseField } from '../base.ts'
import { textLike, textSchema } from '../text/shared.ts'
import type { SharedFieldType } from '../types.ts'

export interface TextareaField<N extends string = string> extends BaseField<N> {
  kind: 'textarea'
  placeholder?: string
  maxLength?: number
  rows?: number
  /**
   * One value per line (a choice list). In another language it is translated line by line: as many lines as the
   * default language, in the same order (the lines are matched by position).
   */
  lines?: boolean
}

/** The non-empty lines of a `lines` textarea, trimmed. */
export const linesOf = (value: unknown): string[] => (typeof value === 'string' ? value.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : [])

export const textareaField: SharedFieldType<TextareaField> = {
  kind: 'textarea',
  component: 'FieldTextarea',
  ...textLike,
  translatable: true,
  schema: (field, { required }) => ({ value: textSchema(field, required) }),
  emptyValue: () => ''
}
