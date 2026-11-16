import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'events', 'limits', 'references', 'settings', 'team'],
  tables: ['media', 'mediaLocales', 'mediaOrphans']
})
