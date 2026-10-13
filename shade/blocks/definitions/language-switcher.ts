import * as z from 'zod'
import { defineBlock } from '../define'

/**
 * Language switcher (decision 0015): links to the current page in each of the site's visible languages, each named
 * in its own language. The header has one too; this block puts one anywhere on a page. Shows nothing on a site with
 * one language.
 */
export const languageSwitcher = defineBlock({
  type: 'language-switcher',
  label: 'Language switcher',
  icon: 'i-lucide-languages',
  category: 'content',
  description: 'Links to this page in each of the site\'s languages.',
  props: z.strictObject({
    /** Shown before the links; empty for none. */
    label: z.string().trim().max(60)
  }),
  fields: [
    { kind: 'text', name: 'label', label: 'Label', help: 'Shown before the links, e.g. "Read this in". Empty for none.', maxLength: 60 }
  ],
  variants: [
    { value: 'inline', label: 'Inline' },
    { value: 'list', label: 'List' }
  ],
  defaultVariant: 'inline',
  defaultProps: { label: '' }
})
