import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'entries', 'errors', 'events', 'fields', 'privacy', 'settings'],
  tables: ['searchDocuments'],
  unguarded: [{
    table: 'searchDocuments',
    why: 'a policy on every ranked row cost search more than four times its time; the search service is the table\'s only door and checks owner and tenant itself'
  }]
})
