import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  // The signing helpers are the kernel's post-webhook.ts (RS9e), so channels no longer needs the webhooks part.
  // RS9g: channels registers its secrets bridge with the packages module (server/bridge.ts), through its front door.
  needs: ['errors', 'packages', 'privacy', 'retention'],
  tables: ['channelDeliveries', 'channels']
})
