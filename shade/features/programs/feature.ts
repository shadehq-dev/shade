import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors', 'privacy', 'team'],
  tables: ['programs']
})
