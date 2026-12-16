import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['email', 'privacy', 'accounts', 'entries'],
  tables: ['contacts'],
  // Modules' tables refer to a contact (`contactReference`, decision 0002 point 24).
  referenceable: ['contacts']
})
