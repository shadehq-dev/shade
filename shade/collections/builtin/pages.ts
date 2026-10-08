import { defineCollection } from '../define'

/** Built-in: pages of the site, edited in the visual editor. */
export const pagesCollection = defineCollection({
  slug: 'pages',
  labels: { singular: 'Page', plural: 'Pages' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title', help: 'Empty for the home page.' },
    {
      kind: 'group',
      name: 'seo',
      label: 'SEO',
      fields: [
        { kind: 'text', name: 'title', label: 'SEO title', maxLength: 120 },
        { kind: 'textarea', name: 'description', label: 'Meta description', maxLength: 320 },
        { kind: 'image', name: 'image', label: 'Social image', aspectRatio: '1200/630' },
        { kind: 'toggle', name: 'noindex', label: 'Hide from search engines' },
        { kind: 'url', name: 'canonical', label: 'Canonical URL' }
      ]
    },
    { kind: 'blocks', name: 'content', label: 'Content' }
  ],
  admin: {
    icon: 'i-lucide-file-text',
    editor: 'visual',
    listColumns: ['title', 'slug', 'status', 'updatedAt'],
    defaultSort: '-updatedAt',
    // Has its own screens (/pages).
    hidden: true
  },
  publicApi: {},
  ai: { read: true, write: true }
})
