import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'events', 'fields', 'limits', 'media', 'references', 'retention', 'settings', 'team'],
  tables: ['entryAiVersions', 'entryGroups', 'entryOutdatedTranslations', 'entryTrash', 'forms', 'formsFields', 'formsFieldsLocales', 'formsLocales', 'formsVersions', 'formsVersionsFields', 'formsVersionsFieldsLocales', 'formsVersionsLocales'],
  referenceable: ['forms']
})
