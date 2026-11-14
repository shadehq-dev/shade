import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'limits', 'settings', 'team', 'usage'],
  tables: ['media', 'mediaLocales', 'mediaOrphans']
})
