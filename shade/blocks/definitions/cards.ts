import * as z from 'zod'
import { defineBlock } from '../define'
import { shortText } from './_shared'

/**
 * Items of a data source as cards, showing the fields editors choose (decision 0005, level 2 "what to show"):
 * which fields, in what order, with what labels. The source, its settings and the fields are edited in the
 * inspector's Data section. For a card designed with blocks, use the List block.
 */
export const cards = defineBlock({
  type: 'cards',
  label: 'Cards',
  icon: 'i-lucide-layout-grid',
  category: 'content',
  description: 'Shows items from a collection as cards, with the fields you choose.',
  props: z.strictObject({
    /** Data source name: `collection:team-members`, `commerce.products`; empty until chosen. */
    source: z.union([z.literal(''), z.string().max(100).regex(/^(collection:[a-z][a-z0-9-]*|[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)$/)]),
    /** The source's settings (sort, limit, filters), validated by the source. */
    parameters: z.record(z.string(), z.unknown()),
    /** Loads the items on every visit (a server island, decision 0017) instead of at publish. */
    live: z.boolean().default(false),
    /** The item fields shown, in order; an empty label shows the value alone. Checked against the source on save. */
    show: z.array(z.strictObject({
      /** Stable id, so the label's translations stay with it (decision 0005). Given on save. */
      id: z.string().max(40).optional(),
      field: z.string().regex(/^[a-zA-Z]\w*$/).max(64),
      label: shortText(80)
    })).max(12),
    columns: z.enum(['1', '2', '3', '4']),
    /** Shown when the source has no items. */
    empty: shortText(200)
  }),
  fields: [
    { kind: 'toggle', name: 'live', label: 'Always up to date', help: 'Loads the items when someone visits, instead of when you publish. Needs the site\'s server.' },
    {
      kind: 'select',
      name: 'columns',
      label: 'Items per row',
      required: true,
      options: [
        { label: '1', value: '1' },
        { label: '2', value: '2' },
        { label: '3', value: '3' },
        { label: '4', value: '4' }
      ]
    },
    { kind: 'text', name: 'empty', label: 'Text when there are no items', maxLength: 200 }
  ],
  variants: [
    { value: 'cards', label: 'Cards', description: 'Each item on a bordered surface.' },
    { value: 'plain', label: 'Plain' }
  ],
  defaultVariant: 'cards',
  defaultProps: { source: '', parameters: {}, live: false, show: [], columns: '3', empty: '' },
  showsFields: true
})
