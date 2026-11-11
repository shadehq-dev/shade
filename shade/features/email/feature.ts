import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'privacy', 'providers', 'queue', 'retention', 'settings'],
  tables: ['emailLog', 'emailSuppressions']
})
