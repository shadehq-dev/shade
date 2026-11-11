import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'settings', 'team', 'usage'],
  tables: ['media', 'mediaLocales', 'mediaOrphans']
})
