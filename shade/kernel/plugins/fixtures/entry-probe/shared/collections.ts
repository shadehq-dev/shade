import { defineCollection } from '@shadestack/plugin-sdk/shared'

/*
 * The collections core's content tests run on (decision 0013): since the built-in collections are forms only, the
 * tests of entries, versions, translations, links, releases, reviews, schedules, media use and the AI's collection
 * tools need collections with blocks, a slug, a singleton and item pages. These are those, with tables of their own
 * (`shade-plugin collections`, then the fixture's migrations). Test only: no instance has them.
 */

/** Entries with an address of their own and a blocks field: what core's tests call pages. */
export const probePages = defineCollection({
  slug: 'entry-probe-pages',
  labels: { singular: 'Page', plural: 'Pages' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, allowEmpty: true, unique: true, from: 'title' },
    {
      kind: 'group',
      name: 'seo',
      label: 'SEO',
      fields: [
        { kind: 'text', name: 'title', label: 'SEO title', maxLength: 120 },
        { kind: 'textarea', name: 'description', label: 'Meta description', maxLength: 320 },
        { kind: 'image', name: 'image', label: 'Social image' },
        { kind: 'toggle', name: 'noindex', label: 'Hide from search engines' }
      ]
    },
    { kind: 'blocks', name: 'content', label: 'Content' }
  ],
  admin: { group: 'Entry probe', icon: 'i-lucide-file-text', listColumns: ['title', 'slug', 'status', 'updatedAt'] },
  publicApi: {},
  linkable: true,
  dataBlocks: true,
  ai: { read: true, write: true },
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'create', 'update'] }
})

/** A singleton with links: what core's tests call the menu. */
export const probeMenu = defineCollection({
  slug: 'entry-probe-menu',
  labels: { singular: 'Menu', plural: 'Menu' },
  singleton: true,
  fields: [
    {
      kind: 'repeater',
      name: 'items',
      label: 'Menu items',
      max: 12,
      itemLabel: 'label',
      fields: [
        { kind: 'text', name: 'label', label: 'Label', required: true, maxLength: 60 },
        { kind: 'link', name: 'link', label: 'Link', required: true }
      ]
    },
    { kind: 'text', name: 'note', label: 'Note', maxLength: 200 },
    { kind: 'link', name: 'button', label: 'Button' },
    { kind: 'select', name: 'align', label: 'Alignment', options: [{ label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }] }
  ],
  admin: { group: 'Entry probe', icon: 'i-lucide-menu' },
  publicApi: {},
  ai: { read: true, write: false },
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'update'] }
})

/** Entries with pages of their own (item pages): what core's tests call posts. */
export const probePosts = defineCollection({
  slug: 'entry-probe-posts',
  labels: { singular: 'Post', plural: 'Posts' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title' },
    { kind: 'date', name: 'date', label: 'Date', index: true },
    { kind: 'textarea', name: 'excerpt', label: 'Summary', maxLength: 300 },
    { kind: 'image', name: 'image', label: 'Image' },
    { kind: 'richtext', name: 'body', label: 'Text' }
  ],
  admin: { group: 'Entry probe', icon: 'i-lucide-newspaper', listColumns: ['title', 'date', 'status', 'updatedAt'], defaultSort: '-date' },
  publicApi: {},
  itemPages: true,
  ai: { read: true, write: true },
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'], ai: ['read', 'create', 'update'] }
})

/** Entries with a tree field (editor plan C3): elements and text, checked with the site's languages when saved. */
export const probeSections = defineCollection({
  slug: 'entry-probe-sections',
  labels: { singular: 'Section', plural: 'Sections' },
  titleField: 'title',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 },
    { kind: 'tree', name: 'body', label: 'Body' }
  ],
  admin: { group: 'Entry probe', icon: 'i-lucide-layout-template', listColumns: ['title', 'status', 'updatedAt'] },
  publicApi: {},
  access: { editor: ['read', 'create', 'update', 'publish', 'delete'] }
})

export const PAGES = probePages.slug
export const MENU = probeMenu.slug
export const POSTS = probePosts.slug
export const SECTIONS = probeSections.slug

export const probeCollections = [probePages, probeMenu, probePosts, probeSections]
