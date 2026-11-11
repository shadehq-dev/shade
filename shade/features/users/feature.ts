import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'privacy', 'providers', 'retention', 'settings', 'team'],
  tables: ['userAccounts', 'userMemberships', 'userSessions', 'userVerifications', 'users']
})
