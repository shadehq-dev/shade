import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  // Consent registers its site data with content delivery (RS9e), so its published category's shape is delivery's.
  needs: ['content-delivery', 'entries', 'privacy', 'retention'],
  tables: ['consentConfigurations', 'consentReceipts']
})
