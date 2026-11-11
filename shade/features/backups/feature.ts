import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'files', 'media', 'providers', 'queue', 'settings', 'team'],
  tables: ['backupRuns']
})
