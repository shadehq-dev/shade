import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['backups', 'email', 'errors', 'limits'],
  tables: ['maintenance']
})
