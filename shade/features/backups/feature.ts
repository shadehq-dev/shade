import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'files', 'media', 'team'],
  tables: ['backupRuns', 'backupSettings', 'backupSecretsCopy']
})
