import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors', 'privacy', 'retention'],
  tables: ['webhookDeliveries', 'webhookEndpoints']
})
