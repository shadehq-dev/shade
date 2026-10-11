import { EMPTY_RICH_TEXT } from '../../features/entries/shared/values'
import * as z from 'zod'
import { defineBlock } from '../define'
import { itemId, requiredText, richText, shortText } from './_shared'

const FaqItem = z.strictObject({
  id: itemId,
  question: requiredText(200),
  answer: richText
})

export const faq = defineBlock({
  type: 'faq',
  label: 'FAQ',
  icon: 'i-lucide-circle-help',
  category: 'content',
  description: 'Questions and answers, optionally with FAQPage structured data.',
  props: z.strictObject({
    headline: shortText(120),
    intro: shortText(400),
    items: z.array(FaqItem).min(1).max(50),
    /** Emit schema.org FAQPage JSON-LD. Only one FAQ block per page should enable this. */
    structuredData: z.boolean()
  }),
  fields: [
    { kind: 'text', name: 'headline', label: 'Headline', maxLength: 120 },
    { kind: 'textarea', name: 'intro', label: 'Intro', rows: 2, maxLength: 400 },
    {
      kind: 'repeater',
      name: 'items',
      label: 'Questions',
      min: 1,
      max: 50,
      itemLabel: 'question',
      addLabel: 'Add question',
      fields: [
        { kind: 'text', name: 'question', label: 'Question', required: true, maxLength: 200 },
        { kind: 'richtext', name: 'answer', label: 'Answer', features: ['bold', 'italic', 'link', 'bulletList'] }
      ]
    },
    {
      kind: 'toggle',
      name: 'structuredData',
      label: 'Add FAQ structured data',
      help: 'Helps search engines show these answers. Enable on one FAQ block per page.'
    }
  ],
  variants: [
    { value: 'accordion', label: 'Accordion' },
    { value: 'list', label: 'List', description: 'All answers visible.' },
    { value: 'two-column', label: 'Two columns', description: 'Headline left, questions right.' }
  ],
  defaultVariant: 'accordion',
  defaultProps: {
    headline: 'Frequently asked questions',
    intro: '',
    items: [{ question: 'A common question?', answer: EMPTY_RICH_TEXT }],
    structuredData: false
  }
})
