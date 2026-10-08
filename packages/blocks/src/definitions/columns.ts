import * as z from 'zod'
import { defineBlock } from '../define'

const gap = z.enum(['sm', 'md', 'lg'])

export const columns = defineBlock({
  type: 'columns',
  label: 'Columns',
  icon: 'i-lucide-columns-3',
  category: 'layout',
  description: 'Two to four columns side by side, stacked on small screens.',
  props: z.strictObject({
    gap,
    verticalAlign: z.enum(['start', 'center', 'end', 'stretch']),
    /** Screen size below which the columns stack. */
    stackBelow: z.enum(['sm', 'md', 'lg']),
    reverseWhenStacked: z.boolean()
  }),
  fields: [
    {
      kind: 'select',
      name: 'gap',
      label: 'Gap',
      options: [
        { label: 'Small', value: 'sm' },
        { label: 'Medium', value: 'md' },
        { label: 'Large', value: 'lg' }
      ]
    },
    {
      kind: 'select',
      name: 'verticalAlign',
      label: 'Vertical alignment',
      options: [
        { label: 'Top', value: 'start' },
        { label: 'Center', value: 'center' },
        { label: 'Bottom', value: 'end' },
        { label: 'Stretch', value: 'stretch' }
      ]
    },
    {
      kind: 'select',
      name: 'stackBelow',
      label: 'Stack on',
      options: [
        { label: 'Phones', value: 'sm' },
        { label: 'Tablets and phones', value: 'md' },
        { label: 'Small laptops and below', value: 'lg' }
      ]
    },
    { kind: 'toggle', name: 'reverseWhenStacked', label: 'Reverse order when stacked' }
  ],
  // The variant is the column count; children must match it exactly.
  variants: [
    { value: '2', label: '2 columns' },
    { value: '3', label: '3 columns' },
    { value: '4', label: '4 columns' }
  ],
  defaultVariant: '2',
  defaultProps: {
    gap: 'md',
    verticalAlign: 'start',
    stackBelow: 'md',
    reverseWhenStacked: false
  },
  nesting: {
    accepts: ['column'],
    // Columns are at most one level deep: never inside another columns block.
    noSelfNesting: true,
    childrenPerVariant: { 2: 2, 3: 3, 4: 4 },
    defaultChildren: ['column', 'column']
  }
})

/** One column of a columns block. Only exists inside `columns`; holds any non-section blocks. */
export const column = defineBlock({
  type: 'column',
  label: 'Column',
  icon: 'i-lucide-rectangle-vertical',
  category: 'layout',
  props: z.strictObject({}),
  fields: [],
  variants: [
    { value: 'default', label: 'Default' }
  ],
  defaultVariant: 'default',
  defaultProps: {},
  nesting: {
    accepts: '*',
    allowedParents: ['columns'],
    allowTopLevel: false,
    maxChildren: 20
  }
})
