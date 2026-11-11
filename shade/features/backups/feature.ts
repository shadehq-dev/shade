import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors'],
  tables: ['backupRuns']
})
