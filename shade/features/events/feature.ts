import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'limits', 'privacy', 'queue', 'retention'],
  tables: ['events']
})
