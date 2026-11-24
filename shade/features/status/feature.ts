import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['backups', 'email', 'errors', 'limits', 'queue'],
  tables: []
})
