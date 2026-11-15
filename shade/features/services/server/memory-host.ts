import { ServiceHostError, type HostedService, type PersonalDataSubject, type ServiceHost, type ServiceHostAnswer, type ServiceHostCall, type ServiceMetricSample } from '../../../kernel/ports.ts'

/*
 * A host in memory for tests (decision 0002 point 14): what shade-services keeps and answers, without Docker. A started service
 * runs at once; a call answers what `answer` says (an echo by default); personal data is what `kept` holds, by email
 * address or user id; the token each start brought is in `tokens`, its log lines in `logs` and its samples in
 * `samples`. `failNext` makes the next request fail with the host's error, as a host that is down or refuses.
 */

export interface MemoryServiceHost {
  serviceHost: ServiceHost
  /** The services it holds, by name, with whether each was registered as trusted. */
  services: Map<string, HostedService & { trusted: boolean, declaration: unknown }>
  /** The token on SHADE's API the last start of each service brought (step H6), by name. */
  tokens: Map<string, string>
  /** Each service's log lines and samples, by name: what `logs` and `metrics` answer. */
  logs: Map<string, string[]>
  samples: Map<string, ServiceMetricSample[]>
  /** Every call it forwarded, with the service's name. */
  calls: (ServiceHostCall & { name: string })[]
  /** Every personal data request, in order. */
  personal: { name: string, operation: 'find' | 'erase', subject: PersonalDataSubject }[]
  /** What each service keeps, by email address or user id: its records. */
  kept: Map<string, Map<string, unknown[]>>
  /** The answer to a call; an echo of its method and path by default. */
  answer: (name: string, call: ServiceHostCall) => ServiceHostAnswer
  /** The next request fails with this error. */
  failNext: (error: ServiceHostError) => void
}

export function memoryServiceHost(): MemoryServiceHost {
  const services: MemoryServiceHost['services'] = new Map()
  const calls: MemoryServiceHost['calls'] = []
  const personal: MemoryServiceHost['personal'] = []
  const kept: MemoryServiceHost['kept'] = new Map()
  const tokens: MemoryServiceHost['tokens'] = new Map()
  const logs: MemoryServiceHost['logs'] = new Map()
  const samples: MemoryServiceHost['samples'] = new Map()
  let failure: ServiceHostError | undefined
  const check = () => {
    const error = failure
    failure = undefined
    if (error) throw error
  }
  const view = ({ trusted: _trusted, declaration: _declaration, ...service }: HostedService & { trusted: boolean, declaration: unknown }): HostedService => service
  const found = (name: string) => {
    const service = services.get(name)
    if (!service) throw new ServiceHostError('NOT_FOUND', `No service is registered as ${name}`)
    return service
  }
  const running = (name: string) => {
    const service = found(name)
    if (service.status !== 'running') throw new ServiceHostError('CONFLICT', `${name} is ${service.status}, not running`)
    return service
  }
  /** The keys a subject names: its address, or its user ids. */
  const keysOf = (subject: PersonalDataSubject) => ('email' in subject ? [subject.email] : subject.userIds)

  // Its methods read `state` when called, so a test's `answer` set later is the one used.
  const serviceHost: ServiceHost = {
    list: async () => {
      check()
      return [...services.values()].map(view)
    },
    register: async (declaration, trusted) => {
      check()
      const name = (declaration as { name: string }).name
      const existing = services.get(name)
      if (existing && existing.status === 'running') throw new ServiceHostError('CONFLICT', `${name} is running: stop it before registering it again`)
      const service = { name, status: 'stopped' as const, desired: 'stopped' as const, isolation: trusted ? 'container' as const : 'gvisor' as const, restarts: 0, trusted, declaration }
      services.set(name, service)
      return view(service)
    },
    start: async (name, token) => {
      check()
      const service = found(name)
      if (service.status === 'running') throw new ServiceHostError('CONFLICT', `${name} is already running`)
      tokens.set(name, token)
      Object.assign(service, { status: 'running', desired: 'running', startedAt: new Date().toISOString() })
      return view(service)
    },
    stop: async (name) => {
      check()
      const service = found(name)
      Object.assign(service, { status: 'stopped', desired: 'stopped' })
      return view(service)
    },
    remove: async (name) => {
      check()
      found(name)
      services.delete(name)
      tokens.delete(name)
    },
    logs: async (name, lines) => {
      check()
      found(name)
      return (logs.get(name) ?? []).slice(-lines)
    },
    metrics: async (name, since) => {
      check()
      found(name)
      return (samples.get(name) ?? []).filter(sample => !since || sample.at >= since)
    },
    call: async (name, call) => {
      check()
      running(name)
      calls.push({ name, ...call })
      return state.answer(name, call)
    },
    personalData: (async (name: string, operation: 'find' | 'erase', subject: PersonalDataSubject) => {
      check()
      running(name)
      personal.push({ name, operation, subject })
      const records = kept.get(name) ?? new Map<string, unknown[]>()
      const keys = keysOf(subject)
      if (operation === 'find') return { records: keys.flatMap(key => records.get(key) ?? []) }
      let deleted = 0
      for (const key of keys) {
        deleted += records.get(key)?.length ?? 0
        records.delete(key)
      }
      return { deleted }
    }) as ServiceHost['personalData']
  }
  const state: MemoryServiceHost = {
    serviceHost,
    services,
    calls,
    personal,
    kept,
    tokens,
    logs,
    samples,
    answer: (_name, call) => ({ status: 200, headers: { 'content-type': 'text/plain' }, body: new TextEncoder().encode(`${call.method} ${call.path}`) }),
    failNext: (error) => {
      failure = error
    }
  }
  return state
}
