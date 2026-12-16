import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['fields', 'limits', 'media', 'references', 'retention', 'settings', 'team'],
  tables: ['entryAiVersions', 'entryGroups', 'entryTrash']
})
