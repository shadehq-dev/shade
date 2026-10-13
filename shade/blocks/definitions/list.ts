import * as z from 'zod'
import { defineBlock } from '../define'
import { shortText } from './_shared'

/**
 * Repeats its blocks for every item of a data source (decision 0013): a collection's published entries, or a
 * plugin's data. Blocks inside are the item template; their props can show an item field (`{ bind: 'title' }`).
 * The source and its settings are edited in the inspector's Data section.
 */
export const list = defineBlock({
  type: 'list',
  label: 'List',
  icon: 'i-lucide-list',
  category: 'layout',
  description: 'Shows items from a collection, repeating the blocks you put inside for each one.',
  props: z.strictObject({
    /** Data source name: `collection:team-members`, `commerce.products`; empty until chosen. */
    source: z.union([z.literal(''), z.string().max(100).regex(/^(collection:[a-z][a-z0-9-]*|[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*)$/)]),
    /** The source's settings (sort, limit, filters), validated by the source. */
    parameters: z.record(z.string(), z.unknown()),
    /** Loads the items on every visit (a server island, decision 0014) instead of at publish. */
    live: z.boolean().default(false),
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
    { value: 'grid', label: 'Grid' },
    { value: 'cards', label: 'Cards', description: 'Each item on a bordered surface.' }
  ],
  defaultVariant: 'grid',
  defaultProps: { source: '', parameters: {}, live: false, columns: '3', empty: '' },
  itemTemplate: true,
  nesting: {
    accepts: '*',
    // Sections are page-level; lists inside lists would multiply requests.
    noSelfNesting: true,
    maxChildren: 20
  }
})
