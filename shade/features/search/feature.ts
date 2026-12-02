import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'entries', 'errors', 'events', 'fields', 'privacy', 'settings'],
  tables: ['searchDocuments']
})
