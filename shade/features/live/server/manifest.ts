import * as z from 'zod'
import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { socketLines, socketProblems } from './sockets.ts'

// The live capability (decision 0010 point 24): live registers the capability it gives (review foundation 3).
// Its lines are the routes with `live`: whoever may read such a route's answer hears when it changes. Untrusted plugins
// too (decision 0008 point 12): a live update says only "ask again", to pages that may already read the route. A trusted plugin's
// sockets (decision 0011 point 21) are lines of it too: two-way connections carry data, so the consent says so.
registerCapability<Record<string, never>>({
  name: 'live',
  feature: 'live',
  allowedFor: 'both',
  params: z.strictObject({}),
  lines: linesWith('live'),
  canBeOptional: true,
  available: () => true
})

// The manifest part `sockets` (decision 0011 point 21; `PluginSocket` is declared in sockets.ts). No `untrusted`: an untrusted
// plugin with this part is refused at load and install, because socket messages carry data.
registerManifestPart({
  key: 'sockets',
  validate: (plugin, problems) => socketProblems(plugin, problems),
  capabilityLines: (plugin) => {
    const { live, users } = socketLines(plugin)
    return { ...(live.length ? { live } : {}), ...(users.length ? { users } : {}) }
  }
})
