import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'limits', 'privacy', 'providers', 'retention', 'settings', 'team'],
  tables: ['userAccounts', 'userLogins', 'userMemberships', 'userSessions', 'userVerifications', 'users'],
  // Contacts link to the account they belong to (decision 0053 point 6).
  referenceable: ['users']
})
