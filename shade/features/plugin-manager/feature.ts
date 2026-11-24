import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'channels', 'content-delivery', 'data-migrations', 'email', 'entries', 'errors', 'events', 'fields', 'files', 'health', 'kv', 'notify', 'paths', 'privacy', 'providers', 'queue', 'realtime', 'retention', 'settings', 'team', 'webhooks'],
  tables: ['instanceRestarts', 'pluginApprovals', 'pluginBackups', 'pluginCapabilities', 'pluginHealthChecks', 'pluginOauthGrants', 'pluginOauthStates', 'pluginOutboundLimits', 'pluginPackagePending', 'pluginPackages', 'pluginPreviousPackages', 'pluginProcessStatus', 'pluginSetup', 'plugins', 'pluginStagedPackages', 'untrustedPluginSettings', 'untrustedPlugins']
})
