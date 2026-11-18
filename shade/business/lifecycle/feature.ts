import { defineFeature } from '../../kernel/feature.ts'

// The lifecycle guard (decision 0055 point 7.10): a helper, no tables; it writes the audit entry and the event.
export default defineFeature({
  needs: ['audit', 'events'],
  tables: []
})
