import { defineFeature } from '../../../kernel/feature.ts'

// Codes and signed links (decision 0002 point 21.8): purpose-bound, expiring, hashed, redeemed under a use limit.
export default defineFeature({
  // Codes ask delivery where a signed link lands (RS9e), through its front door.
  needs: ['accounts', 'contacts', 'content-delivery', 'retention', 'settings'],
  tables: ['codes']
})
