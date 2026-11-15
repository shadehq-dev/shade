import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'files', 'media', 'queue', 'settings', 'team'],
  tables: ['backupRuns', 'backupSettings']
})
