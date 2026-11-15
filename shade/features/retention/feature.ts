import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit'],
  tables: ['retentionPeriods']
})
