import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'events', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['apiTokenRequests', 'apiTokens', 'authAccounts', 'authPasskeys', 'authSessions', 'authTwoFactors', 'authVerifications', 'customRoles', 'teamGroupMembers', 'teamGroups', 'teamMembers'],
  referenceable: ['apiTokens', 'customRoles', 'teamGroups', 'teamMembers']
})
