import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'events', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['apiTokenRequests', 'apiTokens', 'authAccounts', 'authPasskeys', 'authSessions', 'authTwoFactors', 'authUsers', 'authVerifications', 'customRoles', 'teamGroupMembers', 'teamGroups', 'teamLinks', 'teamMemberRuns', 'teamMembers'],
  referenceable: ['apiTokens', 'customRoles', 'teamGroups', 'teamMembers']
})
