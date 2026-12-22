import { defineFeature } from '../../../kernel/feature.ts'

export default defineFeature({
  // RS9g: the six capability parts (channels, files, kv, notify, realtime, webhooks) register their bridges with this
  // module at load (server/capability-bridges.ts), so it needs none of them.
  needs: ['content-delivery', 'email', 'entries', 'errors', 'fields', 'health', 'instance-export', 'paths', 'privacy', 'queue', 'retention', 'settings', 'team'],
  tables: ['instanceRestarts', 'moduleApprovals', 'moduleBackups', 'moduleCapabilities', 'moduleHealthChecks', 'moduleOauthGrants', 'moduleOauthStates', 'moduleOutboundLimits', 'modulePackageFiles', 'modulePackagePending', 'modulePackages', 'modulePreviousPackages', 'moduleProcessStatus', 'moduleRevocations', 'moduleSetup', 'modules', 'moduleStagedPackages', 'untrustedModuleSettings', 'untrustedModules']
})
