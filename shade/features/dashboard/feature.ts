import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'entries', 'packages', 'team'],
  tables: ['dashboardLayouts']
})
