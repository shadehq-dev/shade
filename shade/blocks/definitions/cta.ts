import * as z from 'zod'
import { defineBlock } from '../define'
import { optionalLink, requiredText, shortText } from './_shared'

export const cta = defineBlock({
  type: 'cta',
  label: 'Call to action',
  icon: 'i-lucide-megaphone',
  category: 'marketing',
  description: 'Short pitch with one or two buttons.',
  props: z.strictObject({
    headline: requiredText(120),
    body: shortText(400),
    primaryLabel: requiredText(40),
    primaryLink: optionalLink,
    secondaryLabel: shortText(40),
    secondaryLink: optionalLink
  }),
  fields: [
    { kind: 'text', name: 'headline', label: 'Headline', required: true, maxLength: 120 },
    { kind: 'textarea', name: 'body', label: 'Text', rows: 3, maxLength: 400 },
    { kind: 'text', name: 'primaryLabel', label: 'Button label', required: true, maxLength: 40 },
    { kind: 'link', name: 'primaryLink', label: 'Button link', required: true },
    { kind: 'text', name: 'secondaryLabel', label: 'Secondary button label', maxLength: 40 },
    { kind: 'link', name: 'secondaryLink', label: 'Secondary button link' }
  ],
  variants: [
    { value: 'banner', label: 'Banner', description: 'Full-width, primary background.' },
    { value: 'card', label: 'Card', description: 'Contained card on the page background.' },
    { value: 'inline', label: 'Inline', description: 'Text and buttons on one row.' }
  ],
  defaultVariant: 'banner',
  defaultProps: {
    headline: 'Ready to get started?',
    body: '',
    primaryLabel: 'Contact us',
    primaryLink: null,
    secondaryLabel: '',
    secondaryLink: null
  }
})
