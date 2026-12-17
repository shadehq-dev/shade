import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['content-delivery', 'data', 'entries', 'errors', 'media', 'team'],
  tables: []
})
