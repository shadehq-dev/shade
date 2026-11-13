import { audited, registerAlertRule } from '../../errors/server/index.ts'

// The alert rules about plugins (decision 0019; review foundation 9): read from the plugin manager's audit entries.

// An approval or a revocation too (decision 0007 point 6): trusting code without a signature, or taking that back.
registerAlertRule('plugins', audited({ action: ['plugins.install', 'plugins.limit', 'plugins.approve', 'plugins.revoke'] }))

// Raised by the plugins' health checks on the worker (`raiseAlert`), which know how long a plugin has been unhealthy.
registerAlertRule('plugin-health', async () => null)

// Raised by the features' health round on the worker (`raiseAlert`, decision 0004 point 20.6): an optional feature it paused, or a required one that keeps failing.
registerAlertRule('feature-health', async () => null)
