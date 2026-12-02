import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['entries', 'fields', 'media', 'paths', 'settings'],
  tables: []
})
