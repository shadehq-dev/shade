import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  // RS9g: this part registers its bridge with the packages module (server/bridge.ts), through its front door.
  needs: ['packages', 'privacy', 'retention'],
  tables: ['moduleKvData']
})
