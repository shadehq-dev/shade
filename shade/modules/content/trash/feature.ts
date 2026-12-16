import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['entries', 'media', 'retention', 'team'],
  tables: []
})
