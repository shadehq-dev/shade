import * as z from 'zod'
import { defineBlock } from '../define'
import { iconName, itemId, optionalLink, requiredText, shortText } from './_shared'

const FeatureItem = z.strictObject({
  id: itemId,
  icon: iconName,
  title: requiredText(80),
  description: shortText(300),
  link: optionalLink
})

export const features = defineBlock({
  type: 'features',
  label: 'Features',
  icon: 'i-lucide-layout-grid',
  category: 'marketing',
  description: 'A set of features, services or benefits with icons.',
  props: z.strictObject({
    headline: shortText(120),
    intro: shortText(400),
    columns: z.enum(['2', '3', '4']),
    items: z.array(FeatureItem).min(1).max(12)
  }),
  fields: [
    { kind: 'text', name: 'headline', label: 'Headline', maxLength: 120 },
    { kind: 'textarea', name: 'intro', label: 'Intro', rows: 2, maxLength: 400 },
    {
      kind: 'select',
      name: 'columns',
      label: 'Columns',
      options: [
        { label: '2', value: '2' },
        { label: '3', value: '3' },
        { label: '4', value: '4' }
      ],
      showIf: { field: 'variant', equals: 'grid' }
    },
    {
      kind: 'repeater',
      name: 'items',
      label: 'Features',
      min: 1,
      max: 12,
      itemLabel: 'title',
      addLabel: 'Add feature',
      fields: [
        // An icon name is the same in every language (decision 0015): not translated.
        { kind: 'text', name: 'icon', label: 'Icon', help: 'Lucide icon name, e.g. i-lucide-rocket.', translatable: false },
        { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 80 },
        { kind: 'textarea', name: 'description', label: 'Description', rows: 3, maxLength: 300 },
        { kind: 'link', name: 'link', label: 'Link' }
      ]
    }
  ],
  variants: [
    { value: 'grid', label: 'Grid' },
    { value: 'list', label: 'List', description: 'Icon left, text right, stacked.' },
    { value: 'cards', label: 'Cards', description: 'Grid of bordered cards.' }
  ],
  defaultVariant: 'grid',
  defaultProps: {
    headline: '',
    intro: '',
    columns: '3',
    items: [
      { icon: 'i-lucide-zap', title: 'Fast', description: '', link: null },
      { icon: 'i-lucide-shield-check', title: 'Reliable', description: '', link: null },
      { icon: 'i-lucide-heart', title: 'Friendly', description: '', link: null }
    ]
  }
})
