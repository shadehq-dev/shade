import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors', 'files', 'media', 'providers', 'queue'],
  tables: ['backupRuns']
})
