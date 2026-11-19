import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['email', 'privacy', 'accounts'],
  tables: ['contacts'],
  // Plugins' tables refer to a contact (`contactReference`, decision 0053 point 6).
  referenceable: ['contacts']
})
