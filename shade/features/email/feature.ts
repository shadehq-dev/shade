import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'limits', 'privacy', 'providers', 'retention', 'settings'],
  tables: ['emailLog', 'emailObjections', 'emailSuppressions', 'emailTemplates']
})
