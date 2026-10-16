import { defineCollection } from '../define'

/** Built-in: pages of the site, edited in the visual editor. */
export const pagesCollection = defineCollection({
  slug: 'pages',
  labels: { singular: 'Page', plural: 'Pages' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, allowEmpty: true, unique: true, from: 'title', help: 'Empty for the home page.' },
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
    { kind: 'blocks', name: 'content', label: 'Content' },
    // Item templates (decision 0013): set in the page settings, checked by the pages service.
    { kind: 'text', name: 'templateFor', label: 'Template for', maxLength: 64, translatable: false, help: 'A collection with item pages; empty for a normal page.' },
    { kind: 'slug', name: 'itemPath', label: 'Address of the items', help: 'Items live at /<address>/<slug>.' }
  ],
  admin: {
    icon: 'i-lucide-file-text',
    editor: 'visual',
    listColumns: ['title', 'slug', 'status', 'updatedAt'],
    defaultSort: '-updatedAt',
    // Has its own screens (/pages).
    hidden: true
  },
  // Whether a page is an item template is the CMS's business, not the site's.
  publicApi: { fields: ['title', 'slug', 'seo', 'content'] },
  // AI clients edit pages through the page tools (`pages.*` permissions), never the generic collection tools:
  // the ai role has no `collections.pages.*` permission, so the collection's `ai` option is off.
  ai: false,
  // Pages are written through the pages service (`pages.*`: reserved slugs, templates, page hooks), never the
  // generic collection routes; editors only read them there (the visual editor loads a page's entry).
  access: { editor: ['read'] }
})
