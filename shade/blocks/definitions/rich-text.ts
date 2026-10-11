import { EMPTY_RICH_TEXT } from '../../features/entries/shared/values'
import * as z from 'zod'
import { defineBlock } from '../define'
import { richText } from './_shared'

export const richTextBlock = defineBlock({
  type: 'rich-text',
  label: 'Text',
  icon: 'i-lucide-text',
  category: 'content',
  description: 'Formatted text: headings, paragraphs, lists, links.',
  props: z.strictObject({
    content: richText,
    width: z.enum(['narrow', 'normal', 'wide'])
  }),
  fields: [
    {
      kind: 'richtext',
      name: 'content',
      label: 'Content',
      features: ['bold', 'italic', 'link', 'heading', 'bulletList', 'orderedList', 'blockquote']
    },
    {
      kind: 'select',
      name: 'width',
      label: 'Width',
      options: [
        { label: 'Narrow (reading width)', value: 'narrow' },
        { label: 'Normal', value: 'normal' },
        { label: 'Wide', value: 'wide' }
      ]
    }
  ],
  variants: [
    { value: 'plain', label: 'Plain' },
    { value: 'boxed', label: 'Boxed', description: 'On a surface-coloured card.' }
  ],
  defaultVariant: 'plain',
  defaultProps: {
    content: EMPTY_RICH_TEXT,
    width: 'narrow'
  }
})
