import type * as z from 'zod'
import { grewBy, linesWith, registerCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { adminPlacesOf, ADMIN_PLACE_KINDS } from '../shared/admin-parts.ts'
import {
  NetworkParamsSchema,
  NoCapabilityParams,
  ProcessCapabilityParamsSchema
} from '../shared/capabilities.ts'
import { MAX_SANDBOX_SCHEDULES } from '../shared/untrusted.ts'

/*
 * The definitions of the capabilities without a provider of their own (module platform design §6), registered by the
 * module manager: `http`, `schedule`, `process` and `network`, the entries carried from the manifest's core parts and the
 * admin (`allowedSources`, `sharedCollections`, `teamRoles`, `adminPlaces`) and the sandbox's (`adminPages`). The others
 * register with the feature that gives them: `accounts` (accounts), `personalData` (privacy), `content`
 * and `rebuild` (content-delivery), `email` (email), `payments` (payments), `kv` (kv), `cache` (cache), `files` (files), `webhooks` (webhooks),
 * `realtime` (realtime), `notify` (notify) and `queue` (queue).
 */

type NoParams = z.infer<typeof NoCapabilityParams>

const always = () => true

/** Hosts and settings as lines: a new host or setting is a new line, so it asks again. */
const hostLines = (params: { hosts?: readonly string[], fromSettings?: readonly string[] }) => [
  ...(params.hosts ?? []),
  ...(params.fromSettings ?? []).map(setting => `from setting ${setting}`)
]

registerCapability<NoParams>({
  name: 'http',
  // Untrusted modules: public and session routes only (decision 0009; 0011 unchanged).
  untrusted: (_params, lines) => {
    const closed = lines.filter(line => / \((account|account: .+|token)\)$/.test(line))
    return closed.length ? [`account and token routes need a trusted module: ${closed.join(', ')}`] : []
  },
  params: NoCapabilityParams,
  lines: linesWith('http'),
  canBeOptional: true,
  available: always
})

registerCapability<NoParams>({
  name: 'schedule',
  // Untrusted modules: at most 5, run in the sandbox (decision 0011 point 20); how often each runs is checked with the
  // sandbox package (`sandboxScheduleProblems`).
  untrusted: (_params, lines) => lines.length > MAX_SANDBOX_SCHEDULES ? [`at most ${MAX_SANDBOX_SCHEDULES} schedules: it has ${lines.length}`] : [],
  params: NoCapabilityParams,
  lines: linesWith('schedule'),
  canBeOptional: true,
  available: always
})

type ProcessCapabilityParams = z.infer<typeof ProcessCapabilityParamsSchema>
registerCapability<ProcessCapabilityParams>({
  name: 'process',
  untrusted: false,
  params: ProcessCapabilityParamsSchema,
  lines: linesWith('process', params => Object.keys(params.processes)),
  words: params => Object.entries(params.processes).map(([name, process]) => `${name}: ${process.mode}, ${process.memoryMb ?? 64} MB, at most ${process.maxRestarts ?? 10} restarts`),
  canBeOptional: true,
  // Built (decision 0013 point 12): the worker container role's supervisor runs them.
  available: always,
  wider: (prev, next) => Object.entries(next.processes).flatMap(([name, process]) => {
    const before = prev.processes[name]
    if (!before) return []
    return [
      ...grewBy(`${name} memoryMb`, before.memoryMb, process.memoryMb, 64),
      ...grewBy(`${name} maxRestarts`, before.maxRestarts, process.maxRestarts, 10),
      ...(before.mode === 'singleton' && process.mode === 'per-instance' ? [`${name} runs on every worker (per-instance)`] : [])
    ]
  })
})

type NetworkParams = z.infer<typeof NetworkParamsSchema>
registerCapability<NetworkParams>({
  name: 'network',
  sandboxName: 'network:request',
  // Untrusted modules: named public hosts only, behind the gate (decision 0011); streams are for trusted modules' processes.
  untrusted: (params) => {
    const problems: string[] = []
    const wildcards = (params.hosts ?? []).filter(host => host.startsWith('*.'))
    if (wildcards.length) problems.push(`hosts with a wildcard need a trusted module: ${wildcards.join(', ')}`)
    if (params.fromSettings?.length) problems.push('hosts from settings need a trusted module')
    if (params.streams?.length) problems.push(`streams need a trusted module: ${params.streams.join(', ')}`)
    return problems
  },
  params: NetworkParamsSchema,
  // Each stream with its protocol is a line too (decision 0014 point 13), so a new one asks again.
  lines: linesWith('network', params => [...hostLines(params), ...(params.streams ?? []).map(stream => `stream ${stream}`)]),
  words: params => params.streams?.length ? ['streams: at most 8 open at once, 1 MB per message, closed after 2 minutes without data'] : [],
  canBeOptional: true,
  available: always
})

// The entries carried from the manifest's parts (decision 0011 point 11, second table): lines only, never optional.
for (const name of ['allowedSources', 'sharedCollections', 'teamRoles'] as const) {
  registerCapability<NoParams>({ name, untrusted: false, params: NoCapabilityParams, lines: linesWith(name), canBeOptional: false, available: always })
}

// Where it shows in the admin (decision 0012): for information, asks nothing again (`asksForMore` leaves it out).
registerCapability<NoParams>({
  name: 'adminPlaces',
  untrusted: false,
  params: NoCapabilityParams,
  lines: linesWith('adminPlaces'),
  canBeOptional: false,
  available: always
})

// The sandbox's own (decision 0011): lines from the sandbox package (its pages' titles).
registerCapability<NoParams>({ name: 'adminPages', untrusted: 'only', params: NoCapabilityParams, lines: linesWith('adminPages'), canBeOptional: false, available: always })

/** Where a module shows in the admin, as `adminPlaces` lines: `widgets to-ship`, `panels posts`, `settings general`. */
export function adminPlaceLines(admin: Parameters<typeof adminPlacesOf>[0]): string[] {
  const places = adminPlacesOf(admin)
  return ADMIN_PLACE_KINDS.flatMap(kind => (places[kind] ?? []).map(name => `${kind} ${name}`))
}
