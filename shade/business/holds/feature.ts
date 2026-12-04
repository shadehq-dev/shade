import { defineFeature } from '../../kernel/feature.ts'

// Holds (decision 0002 point 21.5): N of a module's resource until an expiry, or a time range of it, atomic per resource.
export default defineFeature({
  needs: ['events', 'realtime'],
  tables: ['holds', 'holdClaims']
})
