import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['references', 'team'],
  tables: ['maintenance', 'settings']
})
