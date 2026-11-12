import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['entries', 'fields', 'media', 'paths', 'settings'],
  tables: []
})
