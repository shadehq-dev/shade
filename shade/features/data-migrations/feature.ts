import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'queue'],
  tables: ['dataMigrationsTable']
})
