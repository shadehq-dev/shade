import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'entries', 'plugin-manager', 'team'],
  tables: ['dashboardLayouts']
})
