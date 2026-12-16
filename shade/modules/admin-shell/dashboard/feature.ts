import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  needs: ['entries', 'packages', 'team'],
  tables: ['dashboardLayouts']
})
