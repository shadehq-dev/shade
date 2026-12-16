import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['errors', 'privacy', 'retention', 'webhooks'],
  tables: ['channelDeliveries', 'channels']
})
