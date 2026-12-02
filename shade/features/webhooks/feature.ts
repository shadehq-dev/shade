import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors', 'events', 'privacy', 'retention'],
  tables: ['webhookDeliveries', 'webhookEndpoints']
})
