import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['apiTokenRequests', 'apiTokens', 'authAccounts', 'authPasskeys', 'authSessions', 'authTwoFactors', 'authVerifications', 'customRoles', 'teamMembers'],
  referenceable: ['apiTokens', 'customRoles', 'teamMembers']
})
