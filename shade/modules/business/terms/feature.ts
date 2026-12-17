import { defineFeature } from '../../../kernel/feature.ts'

// Terms acceptance (decision 0002 point 21.11): who accepted which terms, and the right of withdrawal.
export default defineFeature({
  needs: ['contacts', 'privacy', 'retention'],
  tables: ['termsAcceptances']
})
