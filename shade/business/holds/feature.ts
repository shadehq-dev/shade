import { defineFeature } from '../../kernel/feature.ts'

// Holds (decision 0055 point 7.5): N of a plugin's resource until an expiry, or a time range of it, atomic per resource.
export default defineFeature({
  needs: ['events', 'realtime'],
  tables: ['holds', 'holdClaims']
})
