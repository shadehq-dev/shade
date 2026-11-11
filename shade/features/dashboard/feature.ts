import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'plugin-manager', 'team'],
  tables: ['dashboardLayouts']
})
