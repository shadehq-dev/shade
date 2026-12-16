import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'fields', 'limits', 'media', 'references', 'retention', 'settings', 'team'],
  tables: ['entryAiVersions', 'entryGroups', 'entryTrash']
})
