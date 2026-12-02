import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'errors', 'events', 'privacy', 'queue', 'retention'],
  tables: ['webhookDeliveries', 'webhookEndpoints']
})
