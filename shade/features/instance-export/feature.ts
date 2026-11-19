import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'entries', 'media', 'paths', 'plugin-manager', 'providers', 'settings', 'team', 'accounts'],
  tables: []
})
