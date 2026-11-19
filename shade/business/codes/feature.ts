import { defineFeature } from '../../kernel/feature.ts'

// Codes and signed links (decision 0055 point 7.8): purpose-bound, expiring, hashed, redeemed under a use limit.
export default defineFeature({
  needs: ['accounts', 'contacts', 'providers', 'retention', 'settings'],
  tables: ['codes']
})
