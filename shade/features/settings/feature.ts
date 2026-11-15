import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'cache', 'references', 'team'],
  tables: ['featureSwitches', 'maintenance', 'settings']
})
