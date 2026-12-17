// The rebuild hears the entries' events (decision 0014).
import './rebuild-events.ts'

// Content delivery's front door for other parts' server code (decision 0003). Grows as parts move off its internals.
// Addresses are the paths part's; through here as they were (decision 0012 moved the address sources to modules).
export { languagesOf, pathOf, publicAddresses, type AddressSource, type PublishedAddress, type PublishedLanguages } from '../../../content/paths/server/index.ts'
// Where signed links land (RS9e): the registry is delivery's; codes asks through linkLanding.
export { linkLanding, registerLinkLanding, type LinkLanding } from './frontends.ts'
export { readModuleModel, registerSiteData, type SiteDataPart } from './public.ts'
// The one build-hook path (decision 0016): a module's call of its build hook is kept in the same log as a frontend's.
export { deliverBuildHook, moduleOwner, type BuildHookBurst, type BuildHookResult } from './build-hooks.ts'
// The rebuild trigger (RS10f): the kernel's context names no module, so the trigger is the port the API registered
// with the kernel at start, read here — the same port the module SDK's `ctx.rebuild` reads.
export { rebuildPortNow as rebuildTrigger, rebuildPortQuiet } from './rebuild-port.ts'
export type { RebuildTrigger } from '../../../../kernel/ports.ts'
