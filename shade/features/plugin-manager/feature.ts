import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'data-migrations', 'email', 'entries', 'errors', 'events', 'fields', 'files', 'forms', 'health', 'kv', 'notify', 'paths', 'payments', 'privacy', 'providers', 'publishing', 'queue', 'realtime', 'retention', 'settings', 'team', 'webhooks'],
  tables: ['instanceRestarts', 'pluginApprovals', 'pluginBackups', 'pluginCapabilities', 'pluginHealthChecks', 'pluginOauthGrants', 'pluginOauthStates', 'pluginOutboundLimits', 'pluginPackagePending', 'pluginPackages', 'pluginProcessStatus', 'plugins', 'untrustedPluginSettings', 'untrustedPlugins']
})
