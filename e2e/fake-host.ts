import { createServer, type Server } from 'node:http'

/**
 * A stand-in for shade-programs (decision 0002 point 14), for the browser tests: the API is pointed at it with
 * SHADE_PROGRAMS_URL and SHADE_PROGRAMS_TOKEN. It keeps the registered programs in memory; a started one runs at once,
 * a call answers its method and path, and a program keeps no personal data. Only the routes SHADE uses, with the token
 * on each. A start brings the program's token on SHADE's API (step H6): the host keeps it, never answers it, and the
 * program's log says what SHADE's content API (at `apiUrl`) answered that token, as a running program calling it would
 * see.
 */
/** How long a stop takes to answer: the real host waits for the container to stop, up to `docker stop`'s 10 seconds. */
const STOP_WAIT_MS = 1500

export function startFakeHost(token: string, apiUrl: string): Promise<{ server: Server, url: string }> {
  const programs = new Map<string, { name: string, status: string, desired: string, isolation: string, restarts: number }>()
  /** Each started program's token on SHADE's API, by name: kept here, never in an answer. */
  const tokens = new Map<string, string>()
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> : {}
    const json = (status: number, value?: unknown) => {
      response.writeHead(status, value === undefined ? {} : { 'content-type': 'application/json' })
      response.end(value === undefined ? undefined : JSON.stringify(value))
    }
    if (request.headers.authorization !== `Bearer ${token}`) return json(401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } })
    const path = new URL(request.url ?? '/', 'http://host').pathname
    if (path === '/v1/programs' && request.method === 'GET') return json(200, { programs: [...programs.values()] })
    if (path === '/v1/programs' && request.method === 'POST') {
      const name = (body.declaration as { name: string }).name
      if (programs.get(name)?.status === 'running') return json(409, { error: { code: 'CONFLICT', message: `${name} is running: stop it before registering it again` } })
      const program = { name, status: 'stopped', desired: 'stopped', isolation: body.trusted ? 'container' : 'gvisor', restarts: 0 }
      programs.set(name, program)
      return json(201, { program })
    }
    const match = /^\/v1\/programs\/([a-z0-9-]+)(\/[a-z/-]+)?$/.exec(path)
    const program = match ? programs.get(match[1]!) : undefined
    if (!match || !program) return json(404, { error: { code: 'NOT_FOUND', message: 'No such program' } })
    const action = match[2] ?? ''
    if (action === '' && request.method === 'DELETE') {
      programs.delete(program.name)
      tokens.delete(program.name)
      return json(204)
    }
    if (action === '/start') {
      if (program.status === 'running') return json(409, { error: { code: 'CONFLICT', message: `${program.name} is already running` } })
      if (typeof body.token !== 'string' || !/^[!-~]{20,512}$/.test(body.token)) return json(422, { error: { code: 'VALIDATION', message: 'Send the token of the program: { token }' } })
      tokens.set(program.name, body.token)
      Object.assign(program, { status: 'running', desired: 'running' })
      return json(202, { program })
    }
    if (action === '/stop') {
      // As shade-programs does: the program is stopped in its list at once, and the answer waits for `docker stop`.
      Object.assign(program, { status: 'stopped', desired: 'stopped' })
      await new Promise(resolve => setTimeout(resolve, STOP_WAIT_MS))
      return json(200, { program })
    }
    if (action === '/logs') {
      const kept = tokens.get(program.name)
      const lines = [`${new Date().toISOString()} host started ${program.name}`]
      if (kept) {
        const answer = await fetch(`${apiUrl}/api/v1/content/site`, { headers: { authorization: `Bearer ${kept}` } }).then(response => response.status, () => 0)
        lines.push(`${new Date().toISOString()} stdout SHADE's content API answered ${answer} to the program's token`)
      }
      return json(200, { lines })
    }
    if (action === '/metrics') {
      return json(200, { samples: program.status === 'running' ? [{ at: new Date().toISOString(), cpuPercent: 1.5, memoryBytes: 64 * 1024 * 1024, memoryLimitBytes: 512 * 1024 * 1024, pids: 3, netRxBytes: 0, netTxBytes: 0, blockReadBytes: 0, blockWriteBytes: 0 }] : [] })
    }
    if (program.status !== 'running') return json(409, { error: { code: 'CONFLICT', message: `${program.name} is ${program.status}, not running` } })
    if (action === '/call') return json(200, { status: 200, headers: { 'content-type': 'text/plain' }, body: Buffer.from(`${String(body.method)} ${String(body.path)}`).toString('base64') })
    if (action === '/personal-data/find') return json(200, { records: [] })
    if (action === '/personal-data/erase') return json(200, { deleted: 0 })
    return json(404, { error: { code: 'NOT_FOUND', message: 'Not found' } })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve({ server, url: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}` })
    })
  })
}
