// The rebuild hears the entries' events (decision 0051).
import './rebuild-events.ts'

// Publishing's front door for other parts' server code (decision 0004). Grows as parts move off its internals.
// Addresses are the paths part's; through here as they were (decision 0013 moved the address sources to plugins).
export { hasAddresses, languagesOf, pathOf, publicAddresses, registerAddressSource, type AddressSource, type PublishedAddress, type PublishedLanguages } from '../../paths/server/index.ts'
export { readPluginModel } from './public.ts'
export { registerPendingAiChanges } from './reviews.ts'
// The one build-hook path (decision 0017): a plugin's call of its build hook is kept in the same log as a frontend's.
export { deliverBuildHook, pluginOwner, type BuildHookBurst, type BuildHookResult } from './build-hooks.ts'
