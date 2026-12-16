import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  // RS5d: no `accounts` — the accounts' entities register themselves (kernel/entities registry) and the export writes them from their declarations.
  needs: ['email', 'entries', 'media', 'paths', 'packages', 'settings', 'team'],
  tables: []
})
