import * as z from 'zod'
import { defineBlock } from '../define'

export const spacer = defineBlock({
  type: 'spacer',
  label: 'Spacer',
  icon: 'i-lucide-separator-horizontal',
  category: 'layout',
  description: 'Vertical space, optionally with a divider line.',
  props: z.strictObject({
    size: z.enum(['xs', 'sm', 'md', 'lg', 'xl'])
  }),
  fields: [
    {
      kind: 'select',
      name: 'size',
      label: 'Size',
      options: [
        { label: 'Extra small', value: 'xs' },
        { label: 'Small', value: 'sm' },
        { label: 'Medium', value: 'md' },
        { label: 'Large', value: 'lg' },
        { label: 'Extra large', value: 'xl' }
      ]
    }
  ],
  variants: [
    { value: 'space', label: 'Space' },
    { value: 'divider', label: 'Divider', description: 'A line in the middle of the space.' }
  ],
  defaultVariant: 'space',
  defaultProps: {
    size: 'md'
  }
})
