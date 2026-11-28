import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'files', 'media', 'queue', 'team'],
  tables: ['backupRuns', 'backupSettings', 'backupSecretsCopy']
})
