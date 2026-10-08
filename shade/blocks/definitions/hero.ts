import * as z from 'zod'
import { defineBlock } from '../define'
import { optionalImage, optionalLink, requiredText, shortText } from './_shared'

export const hero = defineBlock({
  type: 'hero',
  label: 'Hero',
  icon: 'i-lucide-panel-top',
  category: 'hero',
  description: 'Large page opener with headline, text, image and up to two buttons.',
  props: z.strictObject({
    eyebrow: shortText(60),
    headline: requiredText(120),
    subheadline: shortText(400),
    image: optionalImage,
    primaryLabel: shortText(40),
    primaryLink: optionalLink,
    secondaryLabel: shortText(40),
    secondaryLink: optionalLink
  }),
  fields: [
    { kind: 'text', name: 'eyebrow', label: 'Eyebrow', help: 'Small text above the headline.', maxLength: 60 },
    { kind: 'text', name: 'headline', label: 'Headline', required: true, maxLength: 120 },
    { kind: 'textarea', name: 'subheadline', label: 'Subheadline', rows: 3, maxLength: 400 },
    { kind: 'image', name: 'image', label: 'Image', aspectRatio: '4/3' },
    { kind: 'text', name: 'primaryLabel', label: 'Primary button label', maxLength: 40 },
    { kind: 'link', name: 'primaryLink', label: 'Primary button link' },
    { kind: 'text', name: 'secondaryLabel', label: 'Secondary button label', maxLength: 40 },
    { kind: 'link', name: 'secondaryLink', label: 'Secondary button link' }
  ],
  variants: [
    { value: 'centered', label: 'Centered', description: 'Text centered, image below.' },
    { value: 'split', label: 'Split', description: 'Text left, image right.' },
    { value: 'background', label: 'Background image', description: 'Image fills the section behind the text.' }
  ],
  defaultVariant: 'centered',
  defaultProps: {
    eyebrow: '',
    headline: 'A clear, confident headline',
    subheadline: '',
    image: null,
    primaryLabel: '',
    primaryLink: null,
    secondaryLabel: '',
    secondaryLink: null
  }
})
