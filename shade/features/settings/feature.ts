import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'team', 'usage'],
  tables: ['featureSwitches', 'maintenance', 'settings']
})
