import { ServiceHostError, type HostedService, type PersonalDataSubject, type ServiceHost, type ServiceHostAnswer, type ServiceHostCall } from '../../../kernel/ports'

/*
 * A host in memory for tests (decision 0024): what shade-host keeps and answers, without Docker. A started service
 * runs at once; a call answers what `answer` says (an echo by default); personal data is what `kept` holds, by email
 * address or user id. `failNext` makes the next request fail with the host's error, as a host that is down or refuses.
 */

export interface MemoryServiceHost {
  host: ServiceHost
  /** The services it holds, by name, with whether each was registered as trusted. */
  services: Map<string, HostedService & { trusted: boolean, declaration: unknown }>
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
  let failure: ServiceHostError | undefined
  const state: MemoryServiceHost = {
    host: undefined as unknown as ServiceHost,
    services,
    calls,
    personal,
    kept,
    answer: (_name, call) => ({ status: 200, headers: { 'content-type': 'text/plain' }, body: new TextEncoder().encode(`${call.method} ${call.path}`) }),
    failNext: (error) => {
      failure = error
    }
  }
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

  state.host = {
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
    start: async (name) => {
      check()
      const service = found(name)
      if (service.status === 'running') throw new ServiceHostError('CONFLICT', `${name} is already running`)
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
  return state
}
