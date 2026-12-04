import { createServer as createHttpsServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useBreakers } from '../../kernel/breaker.ts'
import { TEST_TLS_CERT, TEST_TLS_KEY } from '../testing/fixtures/outbound-tls.ts'
import { isInternalAddress } from '../../kernel/internal-networks.ts'
import { recordSpans } from '../testing/trace.ts'
import { guardedFetch, OutboundFailure, OutboundRefusal, type OutboundOptions, type OutboundPolicy } from '../../kernel/outbound.ts'

/*
 * One way out for modules (decision 0011 point 13): the rules `moduleFetch` and the sandbox's `/egress` share. A local
 * https server with its own certificate stands in for the internet: names resolve through a stub to a public address,
 * and `dial` sends the connection for a checked address to the local server. Nothing here leaves the
 * machine.
 */

const PUBLIC = '8.8.8.8'
/** Any https host on the default port: the policy under test is the kernel's, not a module's declaration. */
const anyHttps: OutboundPolicy = { check: url => (url.protocol === 'https:' ? { allow: true } : { allow: false, reason: 'scheme' }) }
/** Only api.example.test. */
const onlyApi: OutboundPolicy = { check: url => (url.protocol !== 'https:' ? { allow: false, reason: 'scheme' } : url.hostname === 'api.example.test' ? { allow: true } : { allow: false, reason: 'host' }) }

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    if (error instanceof OutboundRefusal) return error.reason
    throw error
  }
  throw new Error('not refused')
}
const failure = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    if (error instanceof OutboundFailure) return error.reason
    throw error
  }
  throw new Error('did not fail')
}

describe('isInternalAddress', () => {
  it('knows every address that is not the public internet, in IPv4 and IPv6, mapped forms included', () => {
    const inside = [
      '127.0.0.1', '127.255.255.254', '10.0.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.100.100.200', '0.0.0.0',
      '192.0.0.192', '198.18.0.1', '224.0.0.1', '239.255.255.250', '255.255.255.255', '240.0.0.1',
      '::', '::1', '::127.0.0.1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::FFFF:10.0.0.1', '::ffff:0:a9fe:a9fe', '64:ff9b::7f00:1',
      '64:ff9b::10.0.0.1', '64:ff9b:1::1', '2002:7f00:1::', '2002:a9fe:a9fe::1', 'fd00:ec2::254', 'fc00::1', 'fe80::1', 'fe80::1%eth0',
      'fec0::1', 'ff02::1', '100::1', '2001::1',
      // The documentation ranges (TEST-NET-1, -2 and -3) and the old 6to4 relay anycast.
      '192.0.2.1', '198.51.100.7', '203.0.113.10', '192.88.99.1', '::ffff:203.0.113.10',
      // Not an IP address at all: fails closed.
      'localhost', '127.1', '2130706433', '0177.0.0.1', ''
    ]
    for (const ip of inside) expect(isInternalAddress(ip), ip).toBe(true)
    for (const ip of [PUBLIC, '8.8.8.8', '1.1.1.1', '100.63.255.255', '172.32.0.1', '2606:4700:4700::1111', '2001:db8::1', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1']) {
      expect(isInternalAddress(ip), ip).toBe(false)
    }
  })
})

describe('guardedFetch (decision 0011 point 13)', () => {
  let server: Server
  let port = 0
  // Each case with fresh breakers: a failing host in one case does not stop the next one's calls.
  beforeEach(() => useBreakers(null))
  /** Requests the local server saw: method, path, host and authorization header. */
  const seen: { method: string, path: string, host: string, authorization: string | null }[] = []
  const routes: Record<string, (request: IncomingMessage, response: ServerResponse) => void> = {
    '/ok': (_request, response) => response.end('fine'),
    '/echo': (request, response) => {
      let body = ''
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString()
      })
      request.on('end', () => response.end(JSON.stringify({ method: request.method, body, type: request.headers['content-type'] ?? null })))
    },
    '/gzip': (_request, response) => {
      response.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'text/plain' })
      response.end(gzipSync('unpacked'))
    },
    '/bomb': (_request, response) => {
      // 1 MiB of zeros packs into a kilobyte: the cap counts what comes out.
      response.writeHead(200, { 'content-encoding': 'gzip' })
      response.end(gzipSync(Buffer.alloc(1024 * 1024)))
    },
    '/large-declared': (_request, response) => {
      response.writeHead(200, { 'content-length': String(6 * 1024 * 1024) })
      response.end()
    },
    '/large-streamed': (_request, response) => {
      response.writeHead(200)
      const chunk = Buffer.alloc(1024 * 1024)
      for (let index = 0; index < 6; index++) response.write(chunk)
      response.end()
    },
    '/silent': () => {},
    '/trickle': (_request, response) => {
      response.writeHead(200)
      const timer = setInterval(() => response.write('.'), 50)
      response.on('close', () => clearInterval(timer))
    }
  }

  beforeAll(async () => {
    server = createHttpsServer({ key: TEST_TLS_KEY, cert: TEST_TLS_CERT }, (request, response) => {
      const url = new URL(request.url ?? '/', 'https://local')
      seen.push({ method: request.method ?? '', path: url.pathname, host: request.headers.host ?? '', authorization: request.headers.authorization ?? null })
      const redirect = /^\/redirect\/(\d{3})$/.exec(url.pathname)
      if (redirect) {
        response.writeHead(Number(redirect[1]), { location: url.searchParams.get('to') ?? '/ok' })
        response.end()
        return
      }
      const chain = /^\/chain\/(\d+)$/.exec(url.pathname)
      if (chain) {
        const left = Number(chain[1])
        response.writeHead(302, { location: left > 0 ? `/chain/${left - 1}` : '/ok' })
        response.end()
        return
      }
      const route = routes[url.pathname]
      if (route) route(request, response)
      else {
        response.writeHead(404)
        response.end()
      }
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })

  /** The seams: names resolve to `answers` (a public address by default), and every checked address dials the local server. */
  const dialed: string[] = []
  const local = (answers: (host: string) => string[] = () => [PUBLIC]): OutboundOptions => ({
    owner: 'tests',
    resolve: async host => answers(host),
    dial: (address) => {
      dialed.push(address)
      return { host: '127.0.0.1', port }
    },
    ca: TEST_TLS_CERT
  })

  it('makes each call a client span with the host and the status, never the path or the query (decision 0018 point 11.3)', async () => {
    const recording = recordSpans()
    try {
      await guardedFetch('https://api.example.test/ok?email=eva@example.org', {}, onlyApi, local())
      await refusal(guardedFetch('https://other.example.test/secret/path', {}, onlyApi, local()))
      expect(recording.spans.map(span => [span.name, span.attributes, span.options.kind, span.failed])).toEqual([
        ['outbound', { 'host': 'api.example.test', 'http.response.status_code': 200 }, 'client', false],
        ['outbound', { host: 'other.example.test' }, 'client', true]
      ])
      expect(JSON.stringify(recording.spans)).not.toMatch(/eva@|secret|path|ok\?/)
    } finally {
      recording.restore()
    }
  })

  it('stops calling a host whose breaker opened, per owner (decision 0018 point 13)', async () => {
    const failures = local(() => [PUBLIC])
    for (let i = 0; i < 5; i++) await failure(guardedFetch('https://api.example.test/ok', {}, onlyApi, { ...failures, resolve: async () => [] }))
    const before = seen.length
    const recording = recordSpans()
    const open = await guardedFetch('https://api.example.test/ok', {}, onlyApi, failures).catch((error: unknown) => error).finally(() => recording.restore())
    // The span says the breaker refused it (decision 0018 point 13.12).
    expect(recording.spans.map(span => [span.name, span.attributes, span.failed])).toEqual([['outbound', { host: 'api.example.test', breaker: 'open' }, true]])
    expect(open).toBeInstanceOf(OutboundFailure)
    expect(open).toMatchObject({ reason: 'open', target: 'api.example.test' })
    expect((open as OutboundFailure).retryAt).toBeGreaterThan(Date.now())
    expect(seen.length).toBe(before)
    // Another owner's calls to the same host still go out.
    expect((await guardedFetch('https://api.example.test/ok', {}, onlyApi, { ...failures, owner: 'package:other' })).status).toBe(200)
  })

  it('tries the host\'s next checked address when the first cannot be reached (an IPv6 address first, no IPv6 route)', async () => {
    // A port nothing listens on: connecting there is refused, as an address with no route fails.
    const closed = createHttpsServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const deadPort = (closed.address() as AddressInfo).port
    await new Promise(resolve => closed.close(resolve))
    const tried: string[] = []
    const options: OutboundOptions = {
      ...local(() => ['2001:db8::1', PUBLIC]),
      dial: (address) => {
        tried.push(address)
        return { host: '127.0.0.1', port: address === PUBLIC ? port : deadPort }
      }
    }
    const answer = await guardedFetch('https://api.example.test/ok', {}, onlyApi, options)
    expect(await answer.text()).toBe('fine')
    expect(tried).toEqual(['2001:db8::1', PUBLIC])
    // Every address is still checked first: one inside refuses the host before anything connects.
    tried.length = 0
    expect(await refusal(guardedFetch('https://api.example.test/ok', {}, onlyApi, { ...options, resolve: async () => ['2001:db8::1', '10.0.0.5'] }))).toBe('internal')
    expect(tried).toEqual([])
  })

  it('calls an allowed host over https, checking its certificate against the host\'s name', async () => {
    const answer = await guardedFetch('https://api.example.test/ok', {}, onlyApi, local())
    expect(answer.status).toBe(200)
    expect(await answer.text()).toBe('fine')
    expect(seen.at(-1)).toMatchObject({ path: '/ok', host: 'api.example.test' })
    // A certificate for another name is refused by TLS: no answer.
    expect(await failure(guardedFetch('https://api.example.org/ok', {}, anyHttps, local()))).toBe('connection')
  })

  it('sends the method, body and content type a fetch would, and unpacks a compressed answer', async () => {
    const answer = await guardedFetch('https://api.example.test/echo', { method: 'POST', body: new URLSearchParams({ a: '1' }) }, onlyApi, local())
    expect(await answer.json()).toEqual({ method: 'POST', body: 'a=1', type: 'application/x-www-form-urlencoded;charset=UTF-8' })
    const packed = await guardedFetch('https://api.example.test/gzip', {}, onlyApi, local())
    expect(await packed.text()).toBe('unpacked')
    expect(packed.headers.get('content-encoding')).toBeNull()
  })

  it('refuses an address its policy does not allow, plain http, and user names in the address', async () => {
    expect(await refusal(guardedFetch('https://evil.example.test/ok', {}, onlyApi, local()))).toBe('host')
    expect(await refusal(guardedFetch('http://api.example.test/ok', {}, onlyApi, local()))).toBe('scheme')
    expect(await refusal(guardedFetch('file:///etc/passwd', {}, anyHttps, local()))).toBe('scheme')
    expect(await refusal(guardedFetch('https://user:secret@api.example.test/ok', {}, onlyApi, local()))).toBe('address')
    expect(await refusal(guardedFetch('not an address', {}, onlyApi, local()))).toBe('address')
  })

  it('refuses internal addresses written as IPv4, IPv6, mapped, decimal, octal and hexadecimal', async () => {
    dialed.length = 0
    for (const url of [
      'https://127.0.0.1/ok', 'https://10.0.0.5/ok', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/ok', 'https://[::ffff:127.0.0.1]/ok',
      'https://[::ffff:7f00:1]/ok', 'https://[fd00:ec2::254]/ok', 'https://[fe80::1]/ok', 'https://[64:ff9b::7f00:1]/ok', 'https://2130706433/ok',
      'https://0177.0.0.1/ok', 'https://0x7f.1/ok', 'https://127.1/ok', 'https://0/ok', 'https://[::]/ok'
    ]) {
      expect(await refusal(guardedFetch(url, {}, anyHttps, local())), url).toBe('internal')
    }
    expect(dialed).toEqual([])
  })

  it('refuses a host whose DNS answer points inside, even when another of its addresses is public', async () => {
    dialed.length = 0
    expect(await refusal(guardedFetch('https://api.example.test/ok', {}, onlyApi, local(() => ['10.0.0.5'])))).toBe('internal')
    expect(await refusal(guardedFetch('https://api.example.test/ok', {}, onlyApi, local(() => [PUBLIC, '127.0.0.1'])))).toBe('internal')
    expect(await refusal(guardedFetch('https://api.example.test/ok', {}, onlyApi, local(() => ['::ffff:169.254.169.254'])))).toBe('internal')
    expect(await failure(guardedFetch('https://api.example.test/ok', {}, onlyApi, local(() => [])))).toBe('unresolved')
    expect(dialed).toEqual([])
  })

  it('resolves once and connects to the address it checked, so DNS rebinding cannot swap it', async () => {
    dialed.length = 0
    let lookups = 0
    // A rebinding resolver: public the first time, the metadata service after.
    const rebinding = () => (++lookups === 1 ? [PUBLIC] : ['169.254.169.254'])
    expect((await guardedFetch('https://api.example.test/ok', {}, onlyApi, local(rebinding))).status).toBe(200)
    expect(lookups).toBe(1)
    expect(dialed).toEqual([PUBLIC])
  })

  it('follows redirects by hand, checking every hop: an internal or undeclared host, or http, is refused', async () => {
    dialed.length = 0
    const via = (status: number, to: string) => `https://api.example.test/redirect/${status}?to=${encodeURIComponent(to)}`
    expect(await (await guardedFetch(via(302, '/ok'), {}, onlyApi, local())).text()).toBe('fine')
    expect(await refusal(guardedFetch(via(302, 'https://evil.example.test/ok'), {}, onlyApi, local()))).toBe('host')
    expect(await refusal(guardedFetch(via(301, 'http://api.example.test/ok'), {}, onlyApi, local()))).toBe('scheme')
    expect(await refusal(guardedFetch(via(307, 'https://169.254.169.254/latest'), {}, anyHttps, local()))).toBe('internal')
    expect(await refusal(guardedFetch(via(308, 'https://[::ffff:127.0.0.1]/'), {}, anyHttps, local()))).toBe('internal')
    // A redirect to a name that resolves inside.
    const inside = (host: string) => (host === 'inside.example.test' ? ['10.1.2.3'] : [PUBLIC])
    expect(await refusal(guardedFetch(via(302, 'https://inside.example.test/ok'), {}, anyHttps, local(inside)))).toBe('internal')
    expect(dialed.every(address => address === PUBLIC)).toBe(true)
  })

  it('follows at most five redirects, refuses the sixth, and returns a redirect as it is when asked to', async () => {
    expect(await (await guardedFetch('https://api.example.test/chain/4', {}, onlyApi, local())).text()).toBe('fine')
    expect(await refusal(guardedFetch('https://api.example.test/chain/5', {}, onlyApi, local()))).toBe('redirects')
    const manual = await guardedFetch('https://api.example.test/chain/1', {}, onlyApi, { ...local(), redirect: 'manual' })
    expect(manual.status).toBe(302)
    expect(manual.headers.get('location')).toBe('/chain/0')
    expect(await refusal(guardedFetch('https://api.example.test/chain/1', {}, onlyApi, { ...local(), redirect: 'error' }))).toBe('redirects')
  })

  it('turns a POST into a GET on 303, and keeps credentials to their own origin', async () => {
    const to = encodeURIComponent('https://other.example.test/echo')
    const answer = await guardedFetch(`https://api.example.test/redirect/303?to=${to}`, { method: 'POST', body: 'x', headers: { authorization: 'Bearer secret' } }, anyHttps, local())
    expect(await answer.json()).toMatchObject({ method: 'GET', body: '' })
    expect(seen.at(-2)).toMatchObject({ host: 'api.example.test', authorization: 'Bearer secret' })
    expect(seen.at(-1)).toMatchObject({ host: 'other.example.test', authorization: null })
  })

  it('refuses an answer over its cap (5 MB unless set), declared, streamed or unpacked', async () => {
    for (const path of ['/large-declared', '/large-streamed']) {
      expect(await failure(guardedFetch(`https://api.example.test${path}`, {}, onlyApi, local())), path).toBe('size')
    }
    // Under a smaller cap: zlib unpacks in 16 KiB steps through libuv's thread pool, and a 6 MB bomb's 380 of them took
    // up to 10 seconds with other suites running beside this one.
    expect(await failure(guardedFetch('https://api.example.test/bomb', {}, onlyApi, { ...local(), maxBytes: 256 * 1024 }))).toBe('size')
  })

  it('gives up after its time limit, whether the host is silent or trickles, and stops when the caller aborts', async () => {
    expect(await failure(guardedFetch('https://api.example.test/silent', {}, onlyApi, { ...local(), timeoutMs: 300 }))).toBe('timeout')
    expect(await failure(guardedFetch('https://api.example.test/trickle', {}, onlyApi, { ...local(), timeoutMs: 300 }))).toBe('timeout')
    // A resolver that never answers counts against the same limit.
    expect(await failure(guardedFetch('https://api.example.test/ok', {}, onlyApi, { ...local(), resolve: () => new Promise(() => {}), timeoutMs: 300 }))).toBe('timeout')
    const controller = new AbortController()
    const call = guardedFetch('https://api.example.test/silent', { signal: controller.signal }, onlyApi, local())
    controller.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
  })
})
