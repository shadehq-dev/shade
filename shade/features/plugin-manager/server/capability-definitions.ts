import type * as z from 'zod'
import { derivedLinesOf, kvWords, registerCapability, type CapabilityData, type CapabilityDefinition, type CapabilityName } from '../../../kernel/plugins/capabilities'
import { adminPlacesOf, ADMIN_PLACE_KINDS } from '../shared/admin-parts'
import {
  FilesParamsSchema,
  KvParamsSchema,
  LiveParamsSchema,
  NetworkParamsSchema,
  NoCapabilityParams,
  NotifyParamsSchema,
  ProcessCapabilityParamsSchema,
  QueueParamsSchema,
  SideContainerParamsSchema,
  WebhooksParamsSchema
} from '../shared/capabilities'

/*
 * The definitions of the capabilities without a provider of their own (plugin platform design §6), registered by the
 * plugin manager: `http`, `schedule`, `process` and `network`, the entries carried from the manifest's core parts and the
 * admin (`allowedSources`, `sharedCollections`, `adminPlaces`) and the sandbox's (`blocks`, `adminPages`). The others
 * register with the feature that gives them: `users` (visitors), `personalData` (privacy), `forms` (forms), `content`
 * and `rebuild` (publishing), `email` (email) and `payments` (payments).
 *
 * Capabilities that are decided but not built yet (`queue`, `process`, `files`, `webhooks`, `live`, `notify`,
 * `sideContainer`) are known, with their parameters, so a declaration that asks for one is refused or skipped in plain
 * words ("this SHADE does not offer it yet") rather than as unknown. Each provider's own definition replaces its entry
 * here when it is built (`registerCapability` replaces on re-register). So does `kv`'s, which is the sandbox's own kv
 * here until the kv pull request gives trusted plugins theirs.
 */

type NoParams = z.infer<typeof NoCapabilityParams>

/** The lines the manifest's parts give `name`, then the parameters' own lines. */
const linesWith = <P>(name: CapabilityName, own: (params: P) => string[] = () => []) =>
  (plugin: Parameters<CapabilityDefinition<P>['lines']>[0], params: P) => [...derivedLinesOf(plugin, name), ...own(params)]

const always = () => true
/** Not built yet: required → refused, optional → skipped (`unavailable`). */
const notYet = () => false

/** Keeping something about a person where nothing was kept, or under another retention kind, asks again (§3.4). */
function widerData(prev: CapabilityData | undefined, next: CapabilityData | undefined): string[] {
  if (!prev || !next) return []
  const more: string[] = []
  if (prev.personal === 'none' && next.personal !== 'none') more.push(`keeps data about a person (${next.personal})`)
  if (prev.personal === 'user' && next.personal === 'person') more.push('keeps other personal data')
  if (next.retention !== prev.retention) more.push(`kept under the retention kind ${next.retention ?? 'none'}`)
  return more
}

/** A number that grew, in words: `maxKeys 10000 → 20000`. */
const grew = (label: string, prev: number | undefined, next: number | undefined, fallback: number): string[] =>
  (next ?? fallback) > (prev ?? fallback) ? [`${label} ${prev ?? fallback} → ${next ?? fallback}`] : []

/** Hosts and settings as lines: a new host or setting is a new line, so it asks again. */
const hostLines = (params: { hosts?: readonly string[], fromSettings?: readonly string[] }) => [
  ...(params.hosts ?? []),
  ...(params.fromSettings ?? []).map(setting => `from setting ${setting}`)
]

registerCapability<NoParams>({
  name: 'http',
  allowedFor: 'both',
  params: NoCapabilityParams,
  lines: linesWith('http'),
  // Untrusted plugins: public and session routes only (decision 0011; 0007 unchanged).
  trustProblems: (_params, lines, trust) => {
    if (trust === 'trusted') return []
    const closed = lines.filter(line => / \((user|user: .+|token)\)$/.test(line))
    return closed.length ? [`user and token routes need a trusted plugin: ${closed.join(', ')}`] : []
  },
  canBeOptional: true,
  available: always
})

registerCapability<NoParams>({
  name: 'schedule',
  allowedFor: 'trusted',
  params: NoCapabilityParams,
  lines: linesWith('schedule'),
  canBeOptional: true,
  available: always
})

type ProcessCapabilityParams = z.infer<typeof ProcessCapabilityParamsSchema>
registerCapability<ProcessCapabilityParams>({
  name: 'process',
  allowedFor: 'trusted',
  params: ProcessCapabilityParamsSchema,
  lines: linesWith('process', params => Object.keys(params.processes)),
  words: params => Object.entries(params.processes).map(([name, process]) => `${name}: ${process.mode}, ${process.memoryMb ?? 64} MB, at most ${process.maxRestarts ?? 10} restarts`),
  canBeOptional: true,
  available: notYet,
  wider: (prev, next) => Object.entries(next.processes).flatMap(([name, process]) => {
    const before = prev.processes[name]
    if (!before) return []
    return [
      ...grew(`${name} memoryMb`, before.memoryMb, process.memoryMb, 64),
      ...grew(`${name} maxRestarts`, before.maxRestarts, process.maxRestarts, 10),
      ...(before.mode === 'singleton' && process.mode === 'per-instance' ? [`${name} runs on every worker (per-instance)`] : [])
    ]
  })
})

type NetworkParams = z.infer<typeof NetworkParamsSchema>
registerCapability<NetworkParams>({
  name: 'network',
  allowedFor: 'both',
  params: NetworkParamsSchema,
  lines: linesWith('network', hostLines),
  // Untrusted plugins: named public hosts only, behind the gate (decision 0007).
  trustProblems: (params, _lines, trust) => {
    if (trust === 'trusted') return []
    const problems: string[] = []
    const wildcards = params.hosts.filter(host => host.startsWith('*.'))
    if (wildcards.length) problems.push(`hosts with a wildcard need a trusted plugin: ${wildcards.join(', ')}`)
    if (params.fromSettings?.length) problems.push('hosts from settings need a trusted plugin')
    return problems
  },
  canBeOptional: true,
  available: always
})

type KvParams = z.infer<typeof KvParamsSchema>
registerCapability<KvParams>({
  name: 'kv',
  allowedFor: 'both',
  params: KvParamsSchema,
  lines: linesWith('kv'),
  words: kvWords,
  // The sandbox's own kv until the kv pull request gives trusted plugins `pluginKv` (plugin platform design §7.1 PR 8).
  trustProblems: (_params, _lines, trust) => (trust === 'trusted' ? ['this SHADE does not offer kv to trusted plugins yet'] : []),
  canBeOptional: true,
  available: always,
  wider: (prev, next) => [
    ...grew('maxKeys', prev.maxKeys, next.maxKeys, 10_000),
    ...grew('maxValueBytes', prev.maxValueBytes, next.maxValueBytes, 256 * 1024),
    ...widerData(prev.data, next.data)
  ],
  data: params => params.data
})

type QueueParams = z.infer<typeof QueueParamsSchema>
registerCapability<QueueParams>({
  name: 'queue',
  allowedFor: 'trusted',
  params: QueueParamsSchema,
  lines: linesWith('queue', params => Object.keys(params.queues)),
  words: params => Object.entries(params.queues).map(([name, queue]) => `${name}: ${queue.retries} retries, ${queue.concurrency} at a time`),
  canBeOptional: true,
  available: notYet,
  wider: (prev, next) => [
    ...Object.entries(next.queues).flatMap(([name, queue]) => {
      const before = prev.queues[name]
      return before ? [...grew(`${name} retries`, before.retries, queue.retries, 0), ...grew(`${name} concurrency`, before.concurrency, queue.concurrency, 1)] : []
    }),
    ...widerData(prev.data, next.data)
  ],
  data: params => params.data
})

type FilesParams = z.infer<typeof FilesParamsSchema>
registerCapability<FilesParams>({
  name: 'files',
  allowedFor: 'trusted',
  params: FilesParamsSchema,
  lines: linesWith('files'),
  words: params => [`at most ${Math.round(params.maxBytes / (1024 * 1024))} MB`],
  canBeOptional: true,
  available: notYet,
  wider: (prev, next) => [...grew('maxBytes', prev.maxBytes, next.maxBytes, 0), ...widerData(prev.data, next.data)],
  data: params => params.data
})

type WebhooksParams = z.infer<typeof WebhooksParamsSchema>
registerCapability<WebhooksParams>({
  name: 'webhooks',
  allowedFor: 'trusted',
  params: WebhooksParamsSchema,
  lines: linesWith('webhooks', hostLines),
  canBeOptional: true,
  available: notYet,
  wider: (prev, next) => widerData(prev.data, next.data),
  data: params => params.data
})

type LiveParams = z.infer<typeof LiveParamsSchema>
registerCapability<LiveParams>({
  name: 'live',
  allowedFor: 'trusted',
  params: LiveParamsSchema,
  lines: linesWith('live', params => Object.keys(params.streams)),
  words: params => Object.entries(params.streams).map(([name, stream]) => `${name}: ${stream.audience}`),
  canBeOptional: true,
  available: notYet,
  wider: (prev, next) => Object.entries(next.streams).filter(([name, stream]) => prev.streams[name]?.audience === 'team' && stream.audience === 'users').map(([name]) => `${name} reaches users`)
})

type NotifyParams = z.infer<typeof NotifyParamsSchema>
registerCapability<NotifyParams>({
  name: 'notify',
  allowedFor: 'trusted',
  params: NotifyParamsSchema,
  lines: linesWith('notify', params => params.channels),
  canBeOptional: true,
  available: notYet
})

type SideContainerParams = z.infer<typeof SideContainerParamsSchema>
registerCapability<SideContainerParams>({
  name: 'sideContainer',
  allowedFor: 'trusted',
  params: SideContainerParamsSchema,
  lines: linesWith('sideContainer', params => Object.entries(params.containers).map(([name, container]) => `${name}: ${container.image}`)),
  canBeOptional: true,
  available: notYet,
  wider: (prev, next) => Object.entries(next.containers).flatMap(([name, container]) => {
    const before = prev.containers[name]
    return before ? [...grew(`${name} memoryMb`, before.memoryMb, container.memoryMb, 0), ...grew(`${name} cpus`, before.cpus, container.cpus, 0)] : []
  })
})

// The entries carried from the manifest's parts (decision 0008 point 1, second table): lines only, never optional.
for (const name of ['allowedSources', 'sharedCollections'] as const) {
  registerCapability<NoParams>({ name, allowedFor: 'trusted', params: NoCapabilityParams, lines: linesWith(name), canBeOptional: false, available: always })
}

// Where it shows in the admin (decision 0009): for information, asks nothing again (`asksForMore` leaves it out).
registerCapability<NoParams>({
  name: 'adminPlaces',
  allowedFor: 'trusted',
  params: NoCapabilityParams,
  lines: linesWith('adminPlaces'),
  canBeOptional: false,
  available: always
})

// The sandbox's own (decision 0007): lines from the sandbox package (its blocks' labels, its pages' titles).
for (const name of ['blocks', 'adminPages'] as const) {
  registerCapability<NoParams>({ name, allowedFor: 'untrusted', params: NoCapabilityParams, lines: linesWith(name), canBeOptional: false, available: always })
}

/** Where a plugin shows in the admin, as `adminPlaces` lines: `widgets to-ship`, `panels posts`, `settings general`. */
export function adminPlaceLines(admin: Parameters<typeof adminPlacesOf>[0]): string[] {
  const places = adminPlacesOf(admin)
  return ADMIN_PLACE_KINDS.flatMap(kind => (places[kind] ?? []).map(name => `${kind} ${name}`))
}
