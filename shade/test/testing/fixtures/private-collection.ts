import { defineCollection } from '../../../modules/content/entries/shared/define.ts'

/**
 * A collection whose entries hold personal data no module or program may reach (decision 0010 point 4): its actions
 * carry the class `never-module`. Core has no built-in collection of its own, so the tests that check what stays with
 * admins register this one.
 */
export const privateCollection = defineCollection({
  slug: 'private-notes',
  classes: ['never-package'],
  labels: { singular: 'Private note', plural: 'Private notes' },
  titleField: 'title',
  fields: [{ kind: 'text', name: 'title', label: 'Title', required: true }]
})

/** One of its actions, as the tests name them (`read`, `update` …). */
export const privateAction = (verb: string) => `collections.private-notes.${verb}` as never
