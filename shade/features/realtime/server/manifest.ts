import * as z from 'zod'
import { linesWith, registerCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { registerManifestPart } from '../../../kernel/plugins/manifest-parts.ts'
import { realtimeProblems, socketLines } from './sockets.ts'

// The realtime capability (decision 0049 point 9.1, was `live`): realtime registers the capability it gives (review
// foundation 3). It has two channels, kept apart on the consent because they are trusted differently. Updates: its lines
// are the routes with `realtime`, whoever may read such a route's answer hears when it changes; untrusted plugins too
// (decision 0008 point 12), since an update says only "ask again", to pages that may already read the route. Sockets
// (decision 0011 point 21): a trusted plugin's two-way connections, a `socket …` line each, since they carry data.
registerCapability<Record<string, never>>({
  name: 'realtime',
  feature: 'realtime',
  allowedFor: 'both',
  params: z.strictObject({}),
  lines: linesWith('realtime'),
  canBeOptional: true,
  available: () => true
})

// The manifest part `realtime` (decision 0011 point 21; `PluginRealtime` is declared in sockets.ts): its `sockets`. No
// `untrusted`: an untrusted plugin with this part is refused at load and install, because socket messages carry data.
registerManifestPart({
  key: 'realtime',
  validate: (plugin, problems) => realtimeProblems(plugin, problems),
  capabilityLines: (plugin) => {
    const { realtime, users } = socketLines(plugin)
    return { ...(realtime.length ? { realtime } : {}), ...(users.length ? { users } : {}) }
  }
})
