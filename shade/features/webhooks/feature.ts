import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['errors', 'privacy', 'retention'],
  tables: ['webhookDeliveries', 'webhookEndpoints']
})
