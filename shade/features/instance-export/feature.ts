import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['email', 'entries', 'media', 'paths', 'packages', 'settings', 'team', 'accounts'],
  tables: []
})
