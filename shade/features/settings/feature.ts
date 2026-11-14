import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'team', 'usage'],
  tables: ['featureSwitches', 'maintenance', 'settings']
})
