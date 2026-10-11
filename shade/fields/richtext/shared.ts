import { RichTextValue } from '../../features/entries/shared/values'
import type { BaseField } from '../base'
import type { SharedFieldType } from '../types'

export type RichTextFeature = 'bold' | 'italic' | 'underline' | 'link' | 'heading' | 'bulletList' | 'orderedList' | 'blockquote' | 'code'

export interface RichTextField<N extends string = string> extends BaseField<N> {
  kind: 'richtext'
  /** Toolbar features enabled for this field. Defaults to bold, italic, link, lists. */
  features?: readonly RichTextFeature[]
}

export const richtextField: SharedFieldType<RichTextField> = {
  kind: 'richtext',
  component: 'FieldRichText',
  translatable: true,
  schema: () => ({ value: RichTextValue }),
  plan: (_field, { scalar }) => scalar({ kind: 'jsonb', tsType: 'RichTextValue' }),
  emptyValue: () => null,
  cell: () => '…'
}
