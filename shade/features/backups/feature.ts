import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors', 'files', 'providers'],
  tables: ['backupRuns']
})
