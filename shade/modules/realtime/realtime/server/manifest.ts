import * as z from 'zod'
import { linesWith, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import './bridge.ts'
import { registerManifestPart } from '../../../../kernel/modules/manifest-parts.ts'
import { forgetEventTopics, subscribeEventTopics } from './event-topics.ts'
import { realtimeProblems, socketLines } from './sockets.ts'

// The realtime capability (decision 0002 point 9.1): realtime registers the capability it gives (review
// foundation 3). It has two channels, kept apart on the consent because they are trusted differently. Updates: its lines
// are the routes with `realtime`, whoever may read such a route's answer hears when it changes; untrusted modules too
// (decision 0011 point 21), since an update says only "ask again", to pages that may already read the route. Sockets
// (decision 0014 point 15): a trusted module's two-way connections, a `socket …` line each, since they carry data.
registerCapability<Record<string, never>>({
  name: 'realtime',
  feature: 'realtime',
  // Untrusted modules: updates only; a socket carries data, so it needs a trusted module.
  untrusted: (_params, lines) => {
    const sockets = lines.filter(line => line.startsWith('socket '))
    return sockets.length ? [`sockets need a trusted plugin: ${sockets.join(', ')}`] : []
  },
  params: z.strictObject({}),
  lines: linesWith('realtime'),
  canBeOptional: true,
  available: () => true
})

// The manifest part `realtime` (decision 0014 point 15; `ModuleRealtime` is declared in sockets.ts): its `sockets`. An
// untrusted module with sockets is refused at load and install by the capability's limits, since socket messages carry data.
registerManifestPart({
  key: 'realtime',
  validate: (plugin, problems) => realtimeProblems(plugin, problems),
  // Its events as updates (decision 0014): immediate subscriptions, forgotten when the catalog loads again.
  reset: forgetEventTopics,
  register: subscribeEventTopics,
  capabilityLines: (plugin) => {
    const { realtime, accounts } = socketLines(plugin)
    return { ...(realtime.length ? { realtime } : {}), ...(accounts.length ? { accounts } : {}) }
  }
})
