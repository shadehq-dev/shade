import * as z from 'zod'
import { defineBlock } from '../define'

export const grid = defineBlock({
  type: 'grid',
  label: 'Grid',
  icon: 'i-lucide-grid-2x2',
  category: 'layout',
  description: 'Places blocks in an evenly sized grid that wraps.',
  props: z.strictObject({
    columns: z.enum(['2', '3', '4', '6']),
    gap: z.enum(['sm', 'md', 'lg'])
  }),
  fields: [
    {
      kind: 'select',
      name: 'columns',
      label: 'Columns on large screens',
      options: [
        { label: '2', value: '2' },
        { label: '3', value: '3' },
        { label: '4', value: '4' },
        { label: '6', value: '6' }
      ]
    },
    {
      kind: 'select',
      name: 'gap',
      label: 'Gap',
      options: [
        { label: 'Small', value: 'sm' },
        { label: 'Medium', value: 'md' },
        { label: 'Large', value: 'lg' }
      ]
    }
  ],
  variants: [
    { value: 'plain', label: 'Plain' },
    { value: 'cards', label: 'Cards', description: 'Each item on a bordered surface.' }
  ],
  defaultVariant: 'plain',
  defaultProps: {
    columns: '3',
    gap: 'md'
  },
  nesting: {
    accepts: '*',
    noSelfNesting: true,
    maxChildren: 24
  }
})
