import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'entries', 'forms', 'media', 'plugin-manager', 'providers', 'settings', 'team', 'users'],
  tables: []
})
