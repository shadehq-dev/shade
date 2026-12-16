import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['team'],
  tables: ['maintenance', 'settings']
})
