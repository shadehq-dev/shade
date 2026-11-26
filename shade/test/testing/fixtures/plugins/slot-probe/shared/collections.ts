import { defineCollection } from '@shadestack/plugin-sdk/shared'

/**
 * The collection its panels stand beside: a panel may only name core's collections or the plugin's own, and core has
 * none of its own since the forms moved to a plugin (decision 0002 point 3). Test only: no instance has it.
 */
export const slotNotes = defineCollection({
  slug: 'slot-probe-notes',
  labels: { singular: 'Slot note', plural: 'Slot notes' },
  titleField: 'title',
  fields: [{ kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 }],
  admin: { group: 'Content', icon: 'i-lucide-sticky-note', listColumns: ['title', 'status', 'updatedAt'] }
})
