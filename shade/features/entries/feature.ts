import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'errors', 'events', 'fields', 'limits', 'media', 'queue', 'references', 'retention', 'settings', 'team'],
  tables: ['entryAiVersions', 'entryGroups', 'entryImports', 'entryOutdatedTranslations', 'entryTrash', 'forms', 'formsFields', 'formsFieldsLocales', 'formsLocales', 'formsVersions', 'formsVersionsFields', 'formsVersionsFieldsLocales', 'formsVersionsLocales'],
  referenceable: ['forms']
})
