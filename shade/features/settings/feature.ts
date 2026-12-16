import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'references', 'team'],
  tables: ['maintenance', 'settings']
})
