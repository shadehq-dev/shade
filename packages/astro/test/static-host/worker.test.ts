import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { edgeFunctionFile, workerFile } from '../../src/static-host/files.ts'
import { forward } from '../../src/static-host/worker.js'

const targets = { userApiUrl: 'https://api.example.com', siteServerUrl: 'https://node.example.com' }

/** A fetch that records what it was asked and answers `answer`. */
function upstream(answer: () => Response = () => new Response('ok')) {
  const calls: { url: string, init: RequestInit & { duplex?: string }, body: string | null }[] = []
  const fetchImpl = async (input: URL | RequestInfo, init: RequestInit = {}) => {
    const body = init.body ? await new Response(init.body).text() : null
    calls.push({ url: String(input), init, body })
    return answer()
  }
  return { calls, fetch: fetchImpl as typeof fetch }
}

describe('the forwarding handler (Cloudflare Pages\' worker, Netlify\'s Edge Function)', () => {
  it('leaves every other path to the static files', async () => {
    const { calls, fetch } = upstream()
    expect(await forward(new Request('https://site.example/over-ons/'), targets, { fetch })).toBeNull()
    expect(await forward(new Request('https://site.example/api/v1/content/site'), targets, { fetch })).toBeNull()
    expect(calls).toEqual([])
  })

  it('forwards the user API with its own Host, the visitor\'s address and cookies, and streams the body', async () => {
    const { calls, fetch } = upstream()
    const request = new Request('https://site.example/api/v1/user/forms/contact?x=1', {
      method: 'POST',
      body: '{"name":"Voorbeeld"}',
      headers: {
        'content-type': 'application/json',
        'cookie': 'shade_user.session=abc',
        'origin': 'https://site.example',
        'cf-connecting-ip': '203.0.113.7',
        'cf-ray': '1',
        'x-nf-request-id': '1',
        'x-nf-client-connection-ip': '198.51.100.2',
        'x-forwarded-for': '198.51.100.1',
        'x-real-ip': '198.51.100.1',
        'connection': 'keep-alive'
      }
    })
    const response = await forward(request, targets, { fetch, clientIp: '203.0.113.7' })
    expect(response!.status).toBe(200)
    const [call] = calls
    expect(call!.url).toBe('https://api.example.com/api/v1/user/forms/contact?x=1')
    expect(call!.init.method).toBe('POST')
    expect(call!.init.redirect).toBe('manual')
    expect(call!.init.duplex).toBe('half')
    expect(call!.body).toBe('{"name":"Voorbeeld"}')
    const sent = Object.fromEntries(new Headers(call!.init.headers))
    expect(sent).toEqual({
      'content-type': 'application/json',
      'cookie': 'shade_user.session=abc',
      'origin': 'https://site.example',
      'x-forwarded-for': '203.0.113.7',
      'x-forwarded-host': 'site.example',
      'x-forwarded-proto': 'https'
    })
  })

  it('sends SHADE_PROXY_SECRET and the visitor\'s address to the user API only, never what the visitor wrote', async () => {
    const secret = 'test-proxy-secret-0123456789abcdef'
    const spoofed = { 'x-shade-proxy-secret': 'guess', 'x-shade-client-ip': '198.51.100.1' }
    const options = { proxySecret: secret, clientIp: '203.0.113.7' }
    const { calls, fetch } = upstream()
    await forward(new Request('https://site.example/api/v1/user/auth/sign-in/email', { method: 'POST', body: '{}', headers: spoofed }), targets, { fetch, ...options })
    const toApi = new Headers(calls[0]!.init.headers)
    expect(toApi.get('x-shade-proxy-secret')).toBe(secret)
    expect(toApi.get('x-shade-client-ip')).toBe('203.0.113.7')

    // The site's Node server never gets the secret; without one nothing of the visitor's own passes either.
    await forward(new Request('https://site.example/_server-islands/Account', { headers: spoofed }), targets, { fetch, ...options })
    await forward(new Request('https://site.example/api/v1/user/account', { headers: spoofed }), targets, { fetch, clientIp: '203.0.113.7' })
    for (const call of calls.slice(1)) {
      const sent = new Headers(call.init.headers)
      expect(sent.get('x-shade-proxy-secret')).toBeNull()
      expect(sent.get('x-shade-client-ip')).toBeNull()
    }

    // A header the visitor wrote is never their address: only what the host saw (clientIp).
    await forward(new Request('https://site.example/api/v1/user/account', { headers: { 'cf-connecting-ip': '198.51.100.9' } }), targets, { fetch, proxySecret: secret })
    const unseen = new Headers(calls.at(-1)!.init.headers)
    expect([unseen.get('x-forwarded-for'), unseen.get('x-shade-client-ip'), unseen.get('cf-connecting-ip')]).toEqual([null, null, null])
  })

  it('passes every Set-Cookie, the status and redirects back; the API\'s cache rule kept, else no-store', async () => {
    const answer = () => {
      const headers = new Headers({ 'location': '/account/', 'cache-control': 'no-store' })
      headers.append('set-cookie', 'shade_user.session=new; Path=/; HttpOnly; Secure')
      headers.append('set-cookie', 'shade_user.state=x; Path=/')
      return new Response(null, { status: 302, headers })
    }
    const response = (await forward(new Request('https://site.example/api/v1/user/auth/sign-in/email', { method: 'POST', body: '{}' }), targets, { fetch: upstream(answer).fetch }))!
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/account/')
    expect(response.headers.getSetCookie()).toEqual(['shade_user.session=new; Path=/; HttpOnly; Secure', 'shade_user.state=x; Path=/'])
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')

    const bare = (await forward(new Request('https://site.example/api/v1/user/account'), targets, { fetch: upstream().fetch }))!
    expect(bare.headers.get('cache-control')).toBe('no-store')
  })

  it('answers islands private, no-store from the site\'s Node server', async () => {
    const { calls, fetch } = upstream(() => new Response('<p>Hallo</p>', { headers: { 'cache-control': 'public, max-age=60' } }))
    const response = (await forward(new Request('https://site.example/_server-islands/Account?e=1&p=2&s=3'), targets, { fetch }))!
    expect(calls[0]!.url).toBe('https://node.example.com/_server-islands/Account?e=1&p=2&s=3')
    expect(calls[0]!.init.body).toBeUndefined()
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.text()).toBe('<p>Hallo</p>')
  })

  it('refuses other methods, large bodies and unknown targets, and says when the service is down', async () => {
    const { calls, fetch } = upstream()
    const put = (await forward(new Request('https://site.example/_server-islands/Account', { method: 'PUT', body: 'x' }), targets, { fetch }))!
    expect(put.status).toBe(405)
    expect(put.headers.get('allow')).toBe('GET, HEAD, POST')
    expect((await forward(new Request('https://site.example/api/v1/user/x', { method: 'OPTIONS' }), targets, { fetch }))!.status).toBe(405)

    const big = new Request('https://site.example/_server-islands/Account', { method: 'POST', body: 'x', headers: { 'content-length': String(2 * 1024 * 1024) } })
    expect((await forward(big, targets, { fetch }))!.status).toBe(413)

    // A body longer than the limit without saying so: the stream fails, nothing is answered by the service.
    const chunk = new Uint8Array(512 * 1024)
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 3; i++) controller.enqueue(chunk)
        controller.close()
      }
    })
    const streaming = new Request('https://site.example/_server-islands/Account', { method: 'POST', body: stream, duplex: 'half' } as RequestInit)
    const sizeOf = async (input: URL | RequestInfo, init: RequestInit = {}) => new Response(await new Response(init.body).arrayBuffer())
    expect((await forward(streaming, targets, { fetch: sizeOf as typeof fetch }))!.status).toBe(413)

    expect((await forward(new Request('https://site.example/_server-islands/Account'), { userApiUrl: targets.userApiUrl }, { fetch }))!.status).toBe(404)
    expect(calls).toEqual([])

    const down = (await forward(new Request('https://site.example/api/v1/user/account'), targets, { fetch: (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch }))!
    expect(down.status).toBe(502)
    expect(down.headers.get('cache-control')).toBe('no-store')
  })
})

describe('the generated _worker.js', () => {
  const dir = mkdtemp(join(tmpdir(), 'shade-worker-'))
  afterAll(async () => rm(await dir, { recursive: true, force: true }))

  it('is a module worker with no imports: forwarded paths go out, the rest to the static files', async () => {
    const source = await readFile(new URL('../../src/static-host/worker.js', import.meta.url), 'utf8')
    const text = workerFile(source, targets)
    expect(text).not.toMatch(/^\s*(import|export (const|function|async))/m)
    const file = join(await dir, '_worker.js')
    await writeFile(file, text)
    const worker = (await import(pathToFileURL(file).href)).default as { fetch: (request: Request, env: { ASSETS: { fetch: typeof fetch } }) => Promise<Response> }

    const assets = { fetch: (async () => new Response('static')) as typeof fetch }
    expect(await (await worker.fetch(new Request('https://site.example/over-ons/'), { ASSETS: assets })).text()).toBe('static')
    // The real fetch: an address nothing listens on answers 502.
    const isolated = workerFile(source, { userApiUrl: 'http://127.0.0.1:9' })
    await writeFile(file.replace('_worker', '_worker2'), isolated)
    const closed = (await import(pathToFileURL(file.replace('_worker', '_worker2')).href)).default as typeof worker
    expect((await closed.fetch(new Request('https://site.example/api/v1/user/account'), { ASSETS: assets })).status).toBe(502)
  })

  it('reads SHADE_PROXY_SECRET from the Pages project\'s environment, never from the file', async () => {
    const source = await readFile(new URL('../../src/static-host/worker.js', import.meta.url), 'utf8')
    const secret = 'test-proxy-secret-0123456789abcdef'
    const text = workerFile(source, targets)
    expect(text).not.toContain(secret)
    expect(text).toContain('env.SHADE_PROXY_SECRET')
    const file = join(await dir, '_worker3.js')
    await writeFile(file, text)
    const worker = (await import(pathToFileURL(file).href)).default as { fetch: (request: Request, env: Record<string, unknown>) => Promise<Response> }
    const seen: Headers[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (_input: URL | RequestInfo, init: RequestInit = {}) => {
      seen.push(new Headers(init.headers))
      return new Response('ok')
    }) as typeof fetch
    try {
      const request = () => new Request('https://site.example/api/v1/user/account', { headers: { 'cf-connecting-ip': '203.0.113.7' } })
      await worker.fetch(request(), { ASSETS: { fetch }, SHADE_PROXY_SECRET: secret })
      await worker.fetch(request(), { ASSETS: { fetch } })
    } finally {
      globalThis.fetch = original
    }
    expect(seen.map(headers => [headers.get('x-shade-proxy-secret'), headers.get('x-shade-client-ip')])).toEqual([[secret, '203.0.113.7'], [null, null]])
  })
})

describe('the generated Netlify Edge Function', () => {
  const dir = mkdtemp(join(tmpdir(), 'shade-edge-'))
  afterAll(async () => rm(await dir, { recursive: true, force: true }))
  type EdgeModule = { default: (request: Request, context: { ip?: string }) => Promise<Response | undefined>, config: { path: string[], name: string } }

  async function load(name: string, forTargets: typeof targets | { userApiUrl: string }) {
    const source = await readFile(new URL('../../src/static-host/worker.js', import.meta.url), 'utf8')
    const text = edgeFunctionFile(source, forTargets)
    const file = join(await dir, `${name}.js`)
    await writeFile(file, text)
    return { text, module: (await import(pathToFileURL(file).href)) as EdgeModule }
  }

  /** Netlify's runtime global and the outgoing fetch, for one call. */
  async function run<T>(environment: Record<string, string>, body: (seen: Headers[]) => Promise<T>): Promise<{ result: T, seen: Headers[] }> {
    const seen: Headers[] = []
    const original = globalThis.fetch
    const global = globalThis as { Netlify?: unknown }
    global.Netlify = { env: { get: (name: string) => environment[name] } }
    globalThis.fetch = (async (_input: URL | RequestInfo, init: RequestInit = {}) => {
      seen.push(new Headers(init.headers))
      return new Response('ok')
    }) as typeof fetch
    try {
      return { result: await body(seen), seen }
    } finally {
      globalThis.fetch = original
      delete global.Netlify
    }
  }

  it('has no imports, and is declared inline for the forwarded paths with a target only', async () => {
    const { text, module } = await load('both', targets)
    expect(text).not.toMatch(/^\s*import /m)
    expect(text.match(/^export .*/gm)).toEqual(['export default async (request, context) => {', expect.stringMatching(/^export const config = \{ path: \[/)])
    expect(module.config).toEqual({ path: ['/api/v1/user/*', '/_server-islands/*'], name: 'SHADE forwarding', generator: '@shadestack/astro' })
    expect((await load('api', { userApiUrl: targets.userApiUrl })).module.config.path).toEqual(['/api/v1/user/*'])
  })

  it('reads SHADE_PROXY_SECRET from Netlify.env and the visitor\'s address from context.ip, never from the file or a header', async () => {
    const secret = 'test-proxy-secret-0123456789abcdef'
    const { text, module } = await load('secret', targets)
    expect(text).not.toContain(secret)
    expect(text).toContain('Netlify.env.get(\'SHADE_PROXY_SECRET\')')
    const request = () => new Request('https://site.example/api/v1/user/account', {
      headers: { 'x-nf-client-connection-ip': '198.51.100.2', 'x-forwarded-for': '198.51.100.3', 'x-shade-client-ip': '198.51.100.4' }
    })
    const { seen } = await run({ SHADE_PROXY_SECRET: secret }, async () => {
      await module.default(request(), { ip: '203.0.113.7' })
      await module.default(new Request('https://site.example/_server-islands/Account'), { ip: '203.0.113.7' })
    })
    expect([seen[0]!.get('x-shade-proxy-secret'), seen[0]!.get('x-shade-client-ip'), seen[0]!.get('x-forwarded-for'), seen[0]!.get('x-nf-client-connection-ip')]).toEqual([secret, '203.0.113.7', '203.0.113.7', null])
    expect([seen[1]!.get('x-shade-proxy-secret'), seen[1]!.get('x-shade-client-ip')]).toEqual([null, null])

    const { seen: without } = await run({}, async () => module.default(request(), { ip: '203.0.113.7' }))
    expect([without[0]!.get('x-shade-proxy-secret'), without[0]!.get('x-shade-client-ip'), without[0]!.get('x-forwarded-for')]).toEqual([null, null, '203.0.113.7'])
  })

  it('answers with the handler\'s rules, and leaves any other path to the static files', async () => {
    const { module } = await load('rules', targets)
    const { result } = await run({}, async () => ({
      other: await module.default(new Request('https://site.example/over-ons/'), { ip: '203.0.113.7' }),
      put: await module.default(new Request('https://site.example/_server-islands/Account', { method: 'PUT', body: 'x' }), { ip: '203.0.113.7' }),
      island: await module.default(new Request('https://site.example/_server-islands/Account'), {})
    }))
    expect(result.other).toBeUndefined()
    expect(result.put!.status).toBe(405)
    expect(result.island!.headers.get('cache-control')).toBe('private, no-store')
    expect(result.island!.headers.get('x-frame-options')).toBe('SAMEORIGIN')
  })
})
