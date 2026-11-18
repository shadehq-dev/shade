import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'events', 'fields', 'limits', 'media', 'queue', 'references', 'retention', 'settings', 'team'],
  tables: ['entryAiVersions', 'entryGroups', 'entryImports', 'entryOutdatedTranslations', 'entryTrash']
})
