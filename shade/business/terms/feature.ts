import { defineFeature } from '../../kernel/feature.ts'

// Terms acceptance (decision 0055 point 7.11): who accepted which terms, and the right of withdrawal.
export default defineFeature({
  needs: ['contacts', 'privacy', 'retention'],
  tables: ['termsAcceptances']
})
