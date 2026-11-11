import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  optional: true,
  needs: ['audit', 'consent', 'email', 'entries', 'errors', 'paths', 'privacy', 'queue', 'retention', 'settings'],
  tables: ['formPluginConnections', 'formSubmissionDeliveries', 'formSubmissions']
})
