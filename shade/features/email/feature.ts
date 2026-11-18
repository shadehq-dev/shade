import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'limits', 'privacy', 'providers', 'queue', 'retention', 'settings'],
  tables: ['emailBulkSubscriptions', 'emailLog', 'emailObjections', 'emailSuppressions', 'emailTemplates']
})
