import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['data', 'entries', 'errors', 'media', 'publishing', 'team'],
  tables: []
})
