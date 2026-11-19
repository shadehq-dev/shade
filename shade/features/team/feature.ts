import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'events', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['apiTokenRequests', 'apiTokens', 'teamCredentials', 'authPasskeys', 'authSessions', 'authTwoFactors', 'authUsers', 'authVerifications', 'teamRoles', 'teamGroupMembers', 'teamGroups', 'teamLinks', 'teamMemberRuns', 'teamMembers'],
  referenceable: ['apiTokens', 'teamRoles', 'teamGroups', 'teamMembers']
})
