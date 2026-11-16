import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'limits', 'queue', 'retention'],
  tables: ['events']
})
