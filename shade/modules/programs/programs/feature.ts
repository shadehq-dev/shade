import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['errors', 'privacy', 'team'],
  tables: ['programs']
})
