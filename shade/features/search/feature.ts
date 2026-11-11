import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['entries', 'errors', 'fields', 'privacy', 'queue', 'settings'],
  tables: ['searchDocuments']
})
