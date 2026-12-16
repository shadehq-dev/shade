import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['channels', 'content-delivery', 'email', 'entries', 'errors', 'fields', 'files', 'health', 'instance-export', 'kv', 'notify', 'paths', 'privacy', 'queue', 'realtime', 'retention', 'settings', 'team', 'webhooks'],
  tables: ['instanceRestarts', 'moduleApprovals', 'moduleBackups', 'moduleCapabilities', 'moduleHealthChecks', 'moduleOauthGrants', 'moduleOauthStates', 'moduleOutboundLimits', 'modulePackagePending', 'modulePackages', 'modulePreviousPackages', 'moduleProcessStatus', 'moduleRevocations', 'moduleSetup', 'modules', 'moduleStagedPackages', 'untrustedModuleSettings', 'untrustedModules']
})
