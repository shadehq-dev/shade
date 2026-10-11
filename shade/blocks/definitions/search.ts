import * as z from 'zod'
import { defineBlock } from '../define'
import { shortText } from './_shared'

/** Site search (decisions 0012, 0020): a search box over the published pages, in the page's language. */
export const search = defineBlock({
  type: 'search',
  label: 'Search',
  icon: 'i-lucide-search',
  category: 'content',
  description: 'A search box over the pages of the site.',
  props: z.strictObject({
    headline: shortText(120),
    placeholder: shortText(80)
  }),
  fields: [
    { kind: 'text', name: 'headline', label: 'Headline', maxLength: 120 },
    { kind: 'text', name: 'placeholder', label: 'Placeholder', help: 'Shown in the empty search box.', maxLength: 80 }
  ],
  variants: [{ value: 'default', label: 'Default' }],
  defaultVariant: 'default',
  defaultProps: { headline: '', placeholder: '' }
})
