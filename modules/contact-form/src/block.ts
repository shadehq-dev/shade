import { defineBlock } from '@shadecms/shade/blocks'
import * as z from 'zod'

/** Contact form block. Posts to `POST /api/visitor/contact-form/submit` (API public role). */
export const contactFormBlock = defineBlock({
  type: 'contact-form.form',
  label: 'Contact form',
  icon: 'i-lucide-mail',
  category: 'form',
  description: 'Name, email and message. Submissions arrive in the admin inbox.',
  props: z.strictObject({
    headline: z.string().trim().max(120),
    intro: z.string().trim().max(400),
    submitLabel: z.string().trim().min(1).max(40),
    successMessage: z.string().trim().min(1).max(300),
    /** Label of the consent checkbox; empty = no checkbox. */
    consentLabel: z.string().trim().max(300)
  }),
  fields: [
    { kind: 'text', name: 'headline', label: 'Headline', maxLength: 120 },
    { kind: 'textarea', name: 'intro', label: 'Intro', rows: 2, maxLength: 400 },
    { kind: 'text', name: 'submitLabel', label: 'Button label', required: true, maxLength: 40 },
    { kind: 'textarea', name: 'successMessage', label: 'Message after sending', required: true, rows: 2 },
    { kind: 'text', name: 'consentLabel', label: 'Consent checkbox label', help: 'Leave empty for no checkbox.' }
  ],
  variants: [
    { value: 'stacked', label: 'Stacked' },
    { value: 'card', label: 'Card' }
  ],
  defaultVariant: 'stacked',
  defaultProps: {
    headline: 'Get in touch',
    intro: '',
    submitLabel: 'Send',
    successMessage: 'Thanks! We will get back to you soon.',
    consentLabel: ''
  }
})
