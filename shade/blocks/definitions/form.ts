import * as z from 'zod'
import { Id } from '../../platform/common'
import { defineBlock } from '../define'
import { shortText } from './_shared'

/**
 * A form built in the form builder (decision 0012): the editor picks one of the forms; the site renders its fields
 * and posts to `/api/visitor/forms/<id>/submit`. Its fields, button and message are edited on the form itself.
 */
export const formBlock = defineBlock({
  type: 'form',
  label: 'Form',
  icon: 'i-lucide-clipboard-list',
  category: 'form',
  description: 'A form you built under Forms. What visitors send arrives under Form submissions.',
  props: z.strictObject({
    form: Id.nullable(),
    headline: shortText(120),
    intro: shortText(400),
    /** Label of the consent checkbox; empty = no checkbox. */
    consentLabel: shortText(300)
  }),
  fields: [
    { kind: 'relation', name: 'form', label: 'Form', to: 'forms', required: true },
    { kind: 'text', name: 'headline', label: 'Headline', maxLength: 120 },
    { kind: 'textarea', name: 'intro', label: 'Intro', rows: 2, maxLength: 400 },
    { kind: 'text', name: 'consentLabel', label: 'Consent checkbox label', help: 'Leave empty for no checkbox.', maxLength: 300 }
  ],
  variants: [
    { value: 'stacked', label: 'Stacked' },
    { value: 'card', label: 'Card' }
  ],
  defaultVariant: 'stacked',
  defaultProps: { form: null, headline: '', intro: '', consentLabel: '' }
})
