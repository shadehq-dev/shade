import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  // RS9f: the files part registers its hashes with backups (server/file-hashes.ts), so backups needs no files.
  needs: ['audit', 'email', 'errors', 'media', 'team'],
  tables: ['backupRuns', 'backupSettings', 'backupSecretsCopy']
})
