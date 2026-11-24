import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'data-migrations', 'plugin-manager'],
  tables: []
})
