import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'limits', 'privacy', 'providers', 'retention', 'settings', 'team'],
  tables: ['userAccounts', 'userMemberships', 'userSessions', 'userVerifications', 'users']
})
