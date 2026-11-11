import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['email', 'privacy', 'queue', 'retention'],
  tables: ['notifications']
})
