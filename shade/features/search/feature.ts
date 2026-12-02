import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'entries', 'errors', 'events', 'fields', 'privacy', 'queue', 'settings'],
  tables: ['searchDocuments']
})
