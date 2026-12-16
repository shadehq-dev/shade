import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['entries', 'privacy', 'retention'],
  tables: ['consentConfigurations', 'consentReceipts']
})
