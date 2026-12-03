import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'entries', 'errors', 'events', 'limits', 'privacy', 'retention', 'settings'],
  tables: ['apiTokenRequests', 'apiTokens', 'teamCredentials', 'teamPasskeys', 'teamSessions', 'teamTwoFactors', 'teamLogins', 'teamVerifications', 'teamRoles', 'teamGroupMembers', 'teamGroups', 'teamLinks', 'teamMemberRuns', 'teamMembers'],
  referenceable: ['apiTokens', 'teamRoles', 'teamGroups', 'teamMembers']
})
