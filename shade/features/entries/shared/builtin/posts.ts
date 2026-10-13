import { defineCollection } from '../define'

/**
 * Built-in: posts (news, blog), each on its own page built from an item template (decision 0013, 0021).
 * A page marked as the posts' template decides how a post looks and where posts live (`/nieuws/<slug>`).
 */
export const postsCollection = defineCollection({
  slug: 'posts',
  labels: { singular: 'Post', plural: 'Posts' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200, index: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title' },
    { kind: 'date', name: 'date', label: 'Date', index: true },
    { kind: 'textarea', name: 'excerpt', label: 'Summary', maxLength: 300, help: 'Shown in lists and as the meta description.' },
    { kind: 'image', name: 'image', label: 'Image' },
    { kind: 'richtext', name: 'body', label: 'Text' },
    {
      kind: 'group',
      name: 'seo',
      label: 'SEO',
      fields: [
        { kind: 'text', name: 'title', label: 'SEO title', maxLength: 120 },
        { kind: 'textarea', name: 'description', label: 'Meta description', maxLength: 320 },
        { kind: 'toggle', name: 'noindex', label: 'Hide from search engines' }
      ]
    }
  ],
  admin: { group: 'Content', icon: 'i-lucide-newspaper', listColumns: ['title', 'date', 'status', 'updatedAt'], defaultSort: '-date' },
  publicApi: {},
  itemPages: true,
  // AI clients may draft posts (MCP); a person publishes. `access.ai` grants the permissions the `ai` option needs.
  ai: { read: true, write: true },
  access: {
    editor: ['read', 'create', 'update', 'publish', 'delete'],
    ai: ['read', 'create', 'update']
  }
})
