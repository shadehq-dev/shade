import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'fields', 'limits', 'settings', 'team'],
  tables: ['media', 'mediaLocales', 'mediaOrphans']
})
