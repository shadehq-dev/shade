import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'limits', 'privacy', 'providers', 'queue', 'retention', 'settings'],
  tables: ['emailLog', 'emailSuppressions', 'emailTemplates']
})
