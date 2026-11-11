import { defineFeature } from '../../kernel/feature.ts'

export default defineFeature({
  needs: ['audit', 'email', 'entries', 'errors', 'fields', 'files', 'forms', 'kv', 'live', 'notify', 'paths', 'payments', 'privacy', 'providers', 'publishing', 'queue', 'retention', 'settings', 'team', 'webhooks'],
  tables: ['instanceRestarts', 'pluginApprovals', 'pluginBackups', 'pluginCapabilities', 'pluginHealthChecks', 'pluginPackagePending', 'pluginPackages', 'pluginProcessStatus', 'plugins', 'untrustedPluginSettings', 'untrustedPlugins']
})
