import { defineCollection } from '@shadestack/plugin-sdk/shared'

/** A collection of its own: its tables are generated into the plugin (`shade-plugin collections`) and its migrations. */
export const itemsCollection = defineCollection({
  slug: 'dev-probe-items',
  labels: { singular: 'Probe item', plural: 'Probe items' },
  titleField: 'title',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true },
    { kind: 'richtext', name: 'body', label: 'Body' }
  ],
  admin: { group: 'Probe', icon: 'i-lucide-flask-conical', listColumns: ['title', 'status'] }
})
