import { readCapped, ServiceHostError, type HostedService, type PersonalDataSubject, type ServiceHost, type ServiceHostCall, type ServiceHostErrorCode, type ServiceMetricSample } from '@shadestack/core/services'

/*
 * The adapter `host` (decisions 0002 point 9 and 0024; shade-services plan step H5): SHADE's side of shade-services'
 * API, on `SHADE_SERVICES_URL` with `SHADE_SERVICES_TOKEN` (config.ts). Every request carries the token; the host is
 * the operator's own, on the instance's network, so this is a plain `fetch`, never `pluginFetch`. A host that cannot be
 * reached, refuses the token or answers something else than its API is UNREACHABLE; its own refusals keep their code
 * and words.
 */

/** How long one request to the host waits, beyond a call's own time. */
const HOST_TIMEOUT_MS = 15_000
/** The host's API answers at most a service's 5 MB, as base64, with room for the rest. */
const MAX_ANSWER_BYTES = 8 * 1024 * 1024

const CODES = new Set<ServiceHostErrorCode>(['NOT_FOUND', 'CONFLICT', 'VALIDATION', 'BAD_GATEWAY', 'TIMEOUT'])

export interface HostAdapterOptions {
  url: string
  token: string
  /** `fetch`, but in tests. */
  fetchImpl?: typeof fetch
}

export function createHostAdapter(options: HostAdapterOptions): ServiceHost {
  const base = options.url.replace(/\/+$/, '')
  const doFetch = options.fetchImpl ?? fetch

  async function request<T>(method: string, path: string, body?: unknown, waitMs = HOST_TIMEOUT_MS): Promise<T> {
    let response: Response
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers: { authorization: `Bearer ${options.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(waitMs)
      })
    } catch (error) {
      throw new ServiceHostError('UNREACHABLE', error instanceof Error && error.name === 'TimeoutError' ? `it did not answer within ${waitMs / 1000} seconds` : `${new URL(base).host} did not answer`)
    }
    if (response.status === 401) throw new ServiceHostError('UNREACHABLE', 'it refused SHADE_SERVICES_TOKEN')
    if (response.status === 204) return undefined as T
    // Counted as it is read, not only by Content-Length: a chunked answer can be as long as it likes.
    const bytes = await readCapped(response, MAX_ANSWER_BYTES)
    if (!bytes) throw new ServiceHostError('UNREACHABLE', 'its answer is too large')
    let parsed: unknown
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
      throw new ServiceHostError('UNREACHABLE', `it answered ${response.status} without JSON: is SHADE_SERVICES_URL shade-services' address?`)
    }
    if (response.ok) return parsed as T
    const error = (parsed as { error?: { code?: unknown, message?: unknown } } | null)?.error
    const code = typeof error?.code === 'string' && CODES.has(error.code as ServiceHostErrorCode) ? error.code as ServiceHostErrorCode : 'UNREACHABLE'
    throw new ServiceHostError(code, typeof error?.message === 'string' ? error.message.slice(0, 500) : `it answered ${response.status}`)
  }

  const path = (name: string, rest = '') => `/v1/services/${encodeURIComponent(name)}${rest}`

  return {
    list: async () => (await request<{ services: HostedService[] }>('GET', '/v1/services')).services,
    register: async (declaration, trusted) => (await request<{ service: HostedService }>('POST', '/v1/services', { declaration, trusted })).service,
    // The service's token on SHADE's API goes in the body, never in the address (the host keeps it, 0600).
    start: async (name, token) => (await request<{ service: HostedService }>('POST', path(name, '/start'), { token })).service,
    stop: async name => (await request<{ service: HostedService }>('POST', path(name, '/stop'))).service,
    remove: async (name) => {
      await request<undefined>('DELETE', path(name))
    },
    logs: async (name, lines) => (await request<{ lines: string[] }>('GET', path(name, `/logs?lines=${lines}`))).lines,
    metrics: async (name, since) => (await request<{ samples: ServiceMetricSample[] }>('GET', path(name, `/metrics${since ? `?since=${encodeURIComponent(since)}` : ''}`))).samples,
    call: async (name: string, call: ServiceHostCall) => {
      const answer = await request<{ status: number, headers: Record<string, string>, body: string }>('POST', path(name, '/call'), {
        method: call.method,
        path: call.path,
        ...(call.port !== undefined ? { port: call.port } : {}),
        ...(call.headers ? { headers: call.headers } : {}),
        ...(call.body ? { body: Buffer.from(call.body).toString('base64') } : {}),
        ...(call.timeoutMs !== undefined ? { timeoutMs: call.timeoutMs } : {})
      }, (call.timeoutMs ?? 10_000) + HOST_TIMEOUT_MS)
      return { status: answer.status, headers: answer.headers, body: new Uint8Array(Buffer.from(answer.body, 'base64')) }
    },
    personalData: ((name: string, operation: 'find' | 'erase', subject: PersonalDataSubject) =>
      request('POST', path(name, `/personal-data/${operation}`), subject, 60_000 + HOST_TIMEOUT_MS)) as ServiceHost['personalData']
  }
}
