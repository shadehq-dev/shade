import * as z from 'zod'
import { defineBlock } from '../define'
import { optionalImage, shortText } from './_shared'

/** A document to download (a PDF from the media library): a title, a short text and the link with its size. */
export const downloadBlock = defineBlock({
  type: 'download',
  label: 'Download',
  icon: 'i-lucide-file-down',
  category: 'content',
  description: 'A PDF from the media library, to open or download.',
  props: z.strictObject({
    /** A document; stored like an image reference (`{ mediaId }`). */
    file: optionalImage,
    title: shortText(120),
    description: shortText(300),
    label: shortText(40)
  }),
  fields: [
    { kind: 'file', name: 'file', label: 'File', required: true, accept: ['application/pdf'] },
    { kind: 'text', name: 'title', label: 'Title', maxLength: 120 },
    { kind: 'textarea', name: 'description', label: 'Description', rows: 2, maxLength: 300 },
    { kind: 'text', name: 'label', label: 'Link label', maxLength: 40 }
  ],
  variants: [
    { value: 'card', label: 'Card' },
    { value: 'link', label: 'Link' }
  ],
  defaultVariant: 'card',
  defaultProps: { file: null, title: '', description: '', label: 'Download' }
})
