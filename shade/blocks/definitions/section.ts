import * as z from 'zod'
import { defineBlock } from '../define'
import { optionalImage } from './_shared'

export const section = defineBlock({
  type: 'section',
  label: 'Section',
  icon: 'i-lucide-square',
  category: 'layout',
  description: 'Groups blocks with a shared background and spacing.',
  props: z.strictObject({
    background: z.enum(['none', 'surface', 'primary', 'image']),
    backgroundImage: optionalImage,
    padding: z.enum(['none', 'sm', 'md', 'lg']),
    width: z.enum(['container', 'full']),
    /** `id` attribute for in-page links (`#pricing`). */
    anchor: z.string().regex(/^([A-Za-z][\w-]{0,49})?$/, 'Letters, numbers and dashes, starting with a letter')
  }),
  fields: [
    {
      kind: 'select',
      name: 'background',
      label: 'Background',
      options: [
        { label: 'None', value: 'none' },
        { label: 'Surface', value: 'surface' },
        { label: 'Primary colour', value: 'primary' },
        { label: 'Image', value: 'image' }
      ]
    },
    { kind: 'image', name: 'backgroundImage', label: 'Background image', showIf: { field: 'background', equals: 'image' } },
    {
      kind: 'select',
      name: 'padding',
      label: 'Vertical padding',
      options: [
        { label: 'None', value: 'none' },
        { label: 'Small', value: 'sm' },
        { label: 'Medium', value: 'md' },
        { label: 'Large', value: 'lg' }
      ]
    },
    {
      kind: 'select',
      name: 'width',
      label: 'Content width',
      options: [
        { label: 'Container', value: 'container' },
        { label: 'Full width', value: 'full' }
      ]
    },
    { kind: 'text', name: 'anchor', label: 'Anchor', help: 'Lets links jump here, e.g. "pricing" for #pricing.' }
  ],
  variants: [
    { value: 'default', label: 'Default' }
  ],
  defaultVariant: 'default',
  defaultProps: {
    background: 'none',
    backgroundImage: null,
    padding: 'md',
    width: 'container',
    anchor: ''
  },
  nesting: {
    accepts: '*',
    allowedParents: [],
    noSelfNesting: true,
    maxChildren: 50
  }
})
