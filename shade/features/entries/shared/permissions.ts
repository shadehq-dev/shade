import { defineModulePermissions } from '../../../kernel/module.ts'

/**
 * The content module's permissions (decision 0010). Entries are `collections.<slug>.*`, registered per collection
 * (`registerCollectionActions`).
 */
export const contentPermissions = defineModulePermissions('content', {
  namespaces: ['content'],
  actions: {
    /**
     * Read the site's published content and its shared parts: settings, languages, data sources, and what
     * plugins add to the read API (read tokens, editors, the ai role).
     */
    'content.read': []
  },
  grants: { editor: ['content.read'], ai: ['content.read'] },
  // Reading the site's public addresses and their titles.
  system: ['content.read'],
  // Reading published content is checked wherever it is served or read on someone's behalf.
  shared: ['content.read'],
  /** Making a preview link of entries (with `content.read`), as a person signed in. */
  steps: { 'content.preview.make': ['in-person', 'never-ai'] }
})
