import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'privacy', 'retention'],
  tables: ['consentConfigurations', 'consentReceipts']
})
