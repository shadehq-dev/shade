import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  // The signing helpers are the kernel's post-webhook.ts (RS9e), so channels no longer needs the webhooks part.
  needs: ['errors', 'privacy', 'retention'],
  tables: ['channelDeliveries', 'channels']
})
