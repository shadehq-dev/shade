import { ProgramHostError, type HostedProgram, type PersonalDataSubject, type ProgramHost, type ProgramHostAnswer, type ProgramHostCall, type ProgramMetricSample } from '../../../kernel/ports.ts'

/*
 * A host in memory for tests (decision 0002 point 14): what shade-programs keeps and answers, without Docker. A started program
 * runs at once; a call answers what `answer` says (an echo by default); personal data is what `kept` holds, by email
 * address or user id; the token each start brought is in `tokens`, its log lines in `logs` and its samples in
 * `samples`. `failNext` makes the next request fail with the host's error, as a host that is down or refuses.
 */

export interface MemoryProgramHost {
  programHost: ProgramHost
  /** The programs it holds, by name, with whether each was registered as trusted. */
  programs: Map<string, HostedProgram & { trusted: boolean, declaration: unknown }>
  /** The token on SHADE's API the last start of each program brought (step H6), by name. */
  tokens: Map<string, string>
  /** Each program's log lines and samples, by name: what `logs` and `metrics` answer. */
  logs: Map<string, string[]>
  samples: Map<string, ProgramMetricSample[]>
  /** Every call it forwarded, with the program's name. */
  calls: (ProgramHostCall & { name: string })[]
  /** Every personal data request, in order. */
  personal: { name: string, operation: 'find' | 'erase', subject: PersonalDataSubject }[]
  /** What each program keeps, by email address or user id: its records. */
  kept: Map<string, Map<string, unknown[]>>
  /** The answer to a call; an echo of its method and path by default. */
  answer: (name: string, call: ProgramHostCall) => ProgramHostAnswer
  /** The next request fails with this error. */
  failNext: (error: ProgramHostError) => void
}

export function memoryProgramHost(): MemoryProgramHost {
  const programs: MemoryProgramHost['programs'] = new Map()
  const calls: MemoryProgramHost['calls'] = []
  const personal: MemoryProgramHost['personal'] = []
  const kept: MemoryProgramHost['kept'] = new Map()
  const tokens: MemoryProgramHost['tokens'] = new Map()
  const logs: MemoryProgramHost['logs'] = new Map()
  const samples: MemoryProgramHost['samples'] = new Map()
  let failure: ProgramHostError | undefined
  const check = () => {
    const error = failure
    failure = undefined
    if (error) throw error
  }
  const view = ({ trusted: _trusted, declaration: _declaration, ...program }: HostedProgram & { trusted: boolean, declaration: unknown }): HostedProgram => program
  const found = (name: string) => {
    const program = programs.get(name)
    if (!program) throw new ProgramHostError('NOT_FOUND', `No program is registered as ${name}`)
    return program
  }
  const running = (name: string) => {
    const program = found(name)
    if (program.status !== 'running') throw new ProgramHostError('CONFLICT', `${name} is ${program.status}, not running`)
    return program
  }
  /** The keys a subject names: its address, or its user ids. */
  const keysOf = (subject: PersonalDataSubject) => ('email' in subject ? [subject.email] : subject.accountIds)

  // Its methods read `state` when called, so a test's `answer` set later is the one used.
  const programHost: ProgramHost = {
    list: async () => {
      check()
      return [...programs.values()].map(view)
    },
    register: async (declaration, trusted) => {
      check()
      const name = (declaration as { name: string }).name
      const existing = programs.get(name)
      if (existing && existing.status === 'running') throw new ProgramHostError('CONFLICT', `${name} is running: stop it before registering it again`)
      const program = { name, status: 'stopped' as const, desired: 'stopped' as const, isolation: trusted ? 'container' as const : 'gvisor' as const, restarts: 0, trusted, declaration }
      programs.set(name, program)
      return view(program)
    },
    start: async (name, token) => {
      check()
      const program = found(name)
      if (program.status === 'running') throw new ProgramHostError('CONFLICT', `${name} is already running`)
      tokens.set(name, token)
      Object.assign(program, { status: 'running', desired: 'running', startedAt: new Date().toISOString() })
      return view(program)
    },
    stop: async (name) => {
      check()
      const program = found(name)
      Object.assign(program, { status: 'stopped', desired: 'stopped' })
      return view(program)
    },
    remove: async (name) => {
      check()
      found(name)
      programs.delete(name)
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
    }) as ProgramHost['personalData']
  }
  const state: MemoryProgramHost = {
    programHost,
    programs,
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
