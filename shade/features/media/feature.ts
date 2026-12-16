import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'limits', 'references', 'settings', 'team'],
  tables: ['media', 'mediaLocales', 'mediaOrphans']
})
