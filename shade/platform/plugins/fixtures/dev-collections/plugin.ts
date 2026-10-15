import { definePlugin } from '@shadecms/plugin-sdk/server'
import { defineCollection } from '@shadecms/plugin-sdk/shared'

/** A plugin with a collection, which development mode can't give tables yet (dev.test.ts). */
export default definePlugin({
  name: 'dev-collections',
  version: '0.0.1',
  description: 'Has a collection',
  collections: [defineCollection({ slug: 'dev-collections-notes', labels: { singular: 'Note', plural: 'Notes' }, fields: [{ kind: 'text', name: 'title', label: 'Title' }] })]
})
