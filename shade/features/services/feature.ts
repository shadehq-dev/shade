import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors', 'privacy', 'queue', 'team'],
  tables: ['services']
})
