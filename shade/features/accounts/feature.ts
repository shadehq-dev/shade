import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'errors', 'limits', 'privacy', 'providers', 'retention', 'settings'],
  tables: ['accountCredentials', 'accountLogins', 'accountRoles', 'accountSessions', 'accountVerifications', 'accounts', 'organisationInvites', 'organisationMembers', 'organisations'],
  // Contacts link to the account they belong to (decision 0002 point 24).
  referenceable: ['accounts']
})
