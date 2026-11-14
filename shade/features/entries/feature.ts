import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'errors', 'fields', 'limits', 'media', 'retention', 'settings', 'team', 'usage'],
  tables: ['entryAiVersions', 'entryGroups', 'entryTrash', 'forms', 'formsFields', 'formsFieldsLocales', 'formsLocales', 'formsVersions', 'formsVersionsFields', 'formsVersionsFieldsLocales', 'formsVersionsLocales'],
  referenceable: ['forms']
})
