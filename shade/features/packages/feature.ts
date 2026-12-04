import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'channels', 'content-delivery', 'email', 'entries', 'errors', 'events', 'fields', 'files', 'health', 'kv', 'notify', 'paths', 'privacy', 'queue', 'realtime', 'retention', 'settings', 'team', 'webhooks'],
  tables: ['instanceRestarts', 'moduleApprovals', 'moduleBackups', 'moduleCapabilities', 'moduleHealthChecks', 'moduleOauthGrants', 'moduleOauthStates', 'moduleOutboundLimits', 'modulePackagePending', 'modulePackages', 'modulePreviousPackages', 'moduleProcessStatus', 'moduleSetup', 'plugins', 'moduleStagedPackages', 'untrustedModuleSettings', 'untrustedModules']
})
