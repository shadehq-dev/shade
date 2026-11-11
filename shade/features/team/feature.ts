import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'privacy', 'retention', 'settings'],
  tables: ['apiTokens', 'authAccounts', 'authPasskeys', 'authSessions', 'authTwoFactors', 'authVerifications', 'customRoles', 'teamMembers'],
  referenceable: ['apiTokens', 'customRoles', 'teamMembers']
})
