import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'limits', 'references', 'settings', 'team'],
  tables: ['media', 'mediaLocales', 'mediaOrphans']
})
