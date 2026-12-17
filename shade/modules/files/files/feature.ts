import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  // Files registers its hashes with backups (RS9f), through its front door.
  needs: ['backups', 'limits', 'retention'],
  tables: ['moduleFileData']
})
