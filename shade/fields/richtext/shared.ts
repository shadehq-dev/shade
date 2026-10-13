import { RichTextValue } from '../../features/entries/shared/values'
import { REQUIRED, type BaseField } from '../base'
import type { SharedFieldType } from '../types'

export type RichTextFeature = 'bold' | 'italic' | 'underline' | 'link' | 'heading' | 'bulletList' | 'orderedList' | 'blockquote' | 'code'

export interface RichTextField<N extends string = string> extends BaseField<N> {
  kind: 'richtext'
  /** Toolbar features enabled for this field. Defaults to bold, italic, link, lists. */
  features?: readonly RichTextFeature[]
}

/** Whether a rich text document holds any text (or a non-text node such as a horizontal rule or an image). */
function hasText(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const record = node as { type?: string, text?: string, content?: unknown[] }
  if (typeof record.text === 'string') return record.text.trim().length > 0
  if (record.type && !['doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'hardBreak'].includes(record.type)) return true
  return (record.content ?? []).some(hasText)
}

export const richtextField: SharedFieldType<RichTextField> = {
  kind: 'richtext',
  component: 'FieldRichText',
  translatable: true,
  // Required: a document with no text at all (`{ type: 'doc', content: [] }`, empty paragraphs) counts as empty.
  schema: (_field, { required }) => ({ value: required ? RichTextValue.refine(hasText, REQUIRED) : RichTextValue }),
  plan: (_field, { scalar }) => scalar({ kind: 'jsonb', tsType: 'RichTextValue' }),
  emptyValue: () => null,
  cell: () => '…'
}
