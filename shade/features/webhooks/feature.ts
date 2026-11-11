import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['audit', 'errors', 'privacy', 'queue', 'retention'],
  tables: ['webhookDeliveries', 'webhookEndpoints']
})
