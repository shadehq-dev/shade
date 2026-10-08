import { defineCollection } from '../define'

const linkFields = [
  { kind: 'text', name: 'label', label: 'Label', required: true, maxLength: 60 },
  { kind: 'link', name: 'link', label: 'Link', required: true }
] as const

/** Built-in singleton: header navigation. Shape matches `NavigationContent` in @shadecms/schema. */
export const navigationCollection = defineCollection({
  slug: 'navigation',
  labels: { singular: 'Navigation', plural: 'Navigation' },
  singleton: true,
  fields: [
    {
      kind: 'repeater',
      name: 'items',
      label: 'Menu items',
      max: 12,
      itemLabel: 'label',
      fields: [
        ...linkFields,
        { kind: 'repeater', name: 'children', label: 'Dropdown items', max: 20, itemLabel: 'label', fields: linkFields }
      ]
    },
    {
      kind: 'group',
      name: 'cta',
      label: 'Call-to-action button',
      fields: [
        { kind: 'text', name: 'label', label: 'Label', maxLength: 60 },
        { kind: 'link', name: 'link', label: 'Link' }
      ]
    }
  ],
  admin: { icon: 'i-lucide-menu', group: 'Layout', hidden: true },
  publicApi: {}
})

/** Built-in singleton: footer. Shape matches `FooterContent` in @shadecms/schema. */
export const footerCollection = defineCollection({
  slug: 'footer',
  labels: { singular: 'Footer', plural: 'Footer' },
  singleton: true,
  fields: [
    {
      kind: 'repeater',
      name: 'columns',
      label: 'Columns',
      max: 6,
      itemLabel: 'title',
      fields: [
        { kind: 'text', name: 'title', label: 'Title', maxLength: 60 },
        { kind: 'repeater', name: 'links', label: 'Links', max: 20, itemLabel: 'label', fields: linkFields }
      ]
    },
    {
      kind: 'repeater',
      name: 'social',
      label: 'Social links',
      max: 10,
      fields: [
        {
          kind: 'select',
          name: 'platform',
          label: 'Platform',
          required: true,
          options: [
            { label: 'Facebook', value: 'facebook' },
            { label: 'Instagram', value: 'instagram' },
            { label: 'LinkedIn', value: 'linkedin' },
            { label: 'X', value: 'x' },
            { label: 'YouTube', value: 'youtube' },
            { label: 'TikTok', value: 'tiktok' },
            { label: 'GitHub', value: 'github' },
            { label: 'Mastodon', value: 'mastodon' }
          ]
        },
        { kind: 'url', name: 'url', label: 'URL', required: true }
      ]
    },
    { kind: 'text', name: 'copyright', label: 'Copyright', help: '{year} is replaced with the current year.', maxLength: 200 }
  ],
  admin: { icon: 'i-lucide-panel-bottom', group: 'Layout', hidden: true },
  publicApi: {}
})
