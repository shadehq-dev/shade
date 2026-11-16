import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['audit', 'entries', 'errors', 'events', 'fields', 'privacy', 'queue', 'settings'],
  tables: ['searchDocuments']
})
