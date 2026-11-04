import { createServer, type Server } from 'node:http'

/**
 * A stand-in for shade-host (decision 0024), for the browser tests: the API is pointed at it with SHADE_HOST_URL and
 * SHADE_HOST_TOKEN. It keeps the registered services in memory; a started one runs at once, a call answers its method
 * and path, and a service keeps no personal data. Only the routes SHADE uses, with the token on each.
 */
export function startFakeHost(token: string): Promise<{ server: Server, url: string }> {
  const services = new Map<string, { name: string, status: string, desired: string, isolation: string, restarts: number }>()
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
    if (path === '/v1/services' && request.method === 'GET') return json(200, { services: [...services.values()] })
    if (path === '/v1/services' && request.method === 'POST') {
      const name = (body.declaration as { name: string }).name
      if (services.get(name)?.status === 'running') return json(409, { error: { code: 'CONFLICT', message: `${name} is running: stop it before registering it again` } })
      const service = { name, status: 'stopped', desired: 'stopped', isolation: body.trusted ? 'container' : 'gvisor', restarts: 0 }
      services.set(name, service)
      return json(201, { service })
    }
    const match = /^\/v1\/services\/([a-z0-9-]+)(\/[a-z/-]+)?$/.exec(path)
    const service = match ? services.get(match[1]!) : undefined
    if (!match || !service) return json(404, { error: { code: 'NOT_FOUND', message: 'No such service' } })
    const action = match[2] ?? ''
    if (action === '' && request.method === 'DELETE') {
      services.delete(service.name)
      return json(204)
    }
    if (action === '/start') {
      if (service.status === 'running') return json(409, { error: { code: 'CONFLICT', message: `${service.name} is already running` } })
      Object.assign(service, { status: 'running', desired: 'running' })
      return json(202, { service })
    }
    if (action === '/stop') {
      Object.assign(service, { status: 'stopped', desired: 'stopped' })
      return json(200, { service })
    }
    if (service.status !== 'running') return json(409, { error: { code: 'CONFLICT', message: `${service.name} is ${service.status}, not running` } })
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
