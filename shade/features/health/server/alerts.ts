import { registerAlertRule } from '../../errors/server/index.ts'

// Raised by the features' health round on the worker (`raiseAlert`, decision 0004 point 20.6): an optional feature it paused, or a required one that keeps failing.
registerAlertRule('feature-health', async () => null)
