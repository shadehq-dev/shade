import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  // RS5d: no `accounts` — the accounts' entities register themselves (kernel/entities registry) and the export writes them from their declarations.
  needs: ['email', 'entries', 'fields', 'media', 'paths', 'packages', 'settings', 'team'],
  // RS6f: the sample content's rows, listed by a sample import and deleted by "Remove sample content".
  tables: ['sampleItems']
})
