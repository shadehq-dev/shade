import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['fields', 'limits', 'media', 'retention', 'settings', 'team'],
  tables: ['entryAiVersions', 'entryGroups', 'entryTrash']
})
