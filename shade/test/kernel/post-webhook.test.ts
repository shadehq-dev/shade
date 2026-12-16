import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer as createHttpsServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TEST_TLS_CERT, TEST_TLS_KEY } from '../testing/fixtures/outbound-tls.ts'
import type { OutboundSeams } from '../../kernel/outbound.ts'
import { buildHookRedirectMessage } from '../../modules/delivery/content-delivery/shared/build-hooks.ts'
import { isInternalAddress } from '../../kernel/internal-networks.ts'
import { postWebhook as post } from '../../kernel/post-webhook.ts'
import { webhookRedirectMessage } from '../../kernel/webhook-addresses.ts'
import { useBreakers } from '../../kernel/breaker.ts'

/** A build hook's call, as the frontends make it. */
const postWebhook = (url: string, options: Omit<Parameters<typeof post>[1], 'redirectMessage'>) => post(url, { ...options, redirectMessage: buildHookRedirectMessage })

/*
 * Core's own webhooks (the frontends' build hooks) go out through `guardedFetch`, like modules' calls: strictly https,
 * public addresses only. As in `outbound.test.ts`, a local https server with its own certificate for *.example.test
 * stands in for the internet: names resolve through a stub, and `dial` sends the connection for a checked address to
 * the local server. Nothing here leaves the machine.
 */

const PUBLIC = '8.8.8.8'
const CONTAINER = '172.18.0.4'
const INTERNAL = 'The webhook points into the server’s own network, which is not allowed here'
const HTTPS = 'The webhook address must start with https://'

describe('postWebhook', () => {
  let server: Server
  let port = 0
  // Each case with fresh breakers: a failing host in one case does not stop the next one's calls.
  beforeEach(() => useBreakers(null))
  /** What the local server received (method, path and query), and the addresses the connections were dialled for. */
  const seen: { method: string, path: string }[] = []
  const dialed: string[] = []

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'https://local')
    seen.push({ method: request.method ?? '', path: `${url.pathname}${url.search}` })
    const status = /^\/status\/(\d{3})$/.exec(url.pathname)
    // `/redirect/<status>?to=<Location>`, or no `Location` at all without `to`.
    const redirect = /^\/redirect(?:\/(\d{3}))?/.exec(url.pathname)
    const to = url.searchParams.get('to')
    if (redirect) response.writeHead(Number(redirect[1] ?? 302), to === null ? {} : { location: to })
    else response.writeHead(status ? Number(status[1]) : 200)
    response.end()
  }

  beforeAll(async () => {
    server = createHttpsServer({ key: TEST_TLS_KEY, cert: TEST_TLS_CERT }, handle)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })
  beforeEach(() => {
    seen.length = 0
    dialed.length = 0
  })

  /** The seams: names resolve to `answers` (a public address by default), and every checked address dials the local server. */
  const local = (answers: (host: string) => string[] = () => [PUBLIC]): OutboundSeams & { owner: string } => ({
    owner: 'webhooks',
    resolve: async host => answers(host),
    dial: (address) => {
      dialed.push(address)
      return { host: '127.0.0.1', port }
    },
    ca: TEST_TLS_CERT
  })

  it('says when the host\'s breaker is open, and sends nothing (decision 0018 point 13)', async () => {
    for (let i = 0; i < 5; i++) expect(await postWebhook('https://deploy.example.test/status/500', local())).toMatchObject({ ok: false, status: 500 })
    const sent = seen.length
    const result = await postWebhook('https://deploy.example.test/hook', local())
    expect(result).toMatchObject({ ok: false, status: null, open: { reason: 'open', target: 'deploy.example.test' } })
    expect(result.error).toMatch(/^SHADE stopped calling deploy\.example\.test after repeated failures; it tries again at \d\d:\d\d UTC$/)
    expect(seen.length).toBe(sent)
  })

  it('posts over https and reports the status only', async () => {
    expect(await postWebhook('https://deploy.example.test/hook', local())).toEqual({ ok: true, status: 200, error: null })
    expect(await postWebhook('https://deploy.example.test/status/500', local())).toEqual({ ok: false, status: 500, error: 'The webhook answered 500' })
    expect(seen).toEqual([{ method: 'POST', path: '/hook' }, { method: 'POST', path: '/status/500' }])
    expect(dialed).toEqual([PUBLIC, PUBLIC])
  })

  it('refuses a lookup that answers public first and internal second, and connects only to the address it checked', async () => {
    // One answer with a public address first and an internal one second: refused, nothing dialled.
    expect(await postWebhook('https://deploy.example.test/hook', local(() => [PUBLIC, '169.254.169.254']))).toEqual({ ok: false, status: null, error: INTERNAL })
    expect(dialed).toEqual([])
    // A rebinding resolver (public the first time, internal after): looked up once, the connection goes to the public
    // address that was checked, never to a second lookup's internal one.
    let lookups = 0
    const rebinding = () => (++lookups === 1 ? [PUBLIC] : ['169.254.169.254'])
    expect(await postWebhook('https://deploy.example.test/hook', local(rebinding))).toMatchObject({ ok: true })
    expect(lookups).toBe(1)
    expect(dialed).toEqual([PUBLIC])
  })

  it('refuses a redirect to an internal address: the redirect is reported, never followed', async () => {
    for (const [to, target] of [['https://169.254.169.254/latest/meta-data', 'https://169.254.169.254'], ['http://shade-site:8081/rebuild', 'http://shade-site:8081'], ['https://inside.example.test/hook', 'https://inside.example.test']]) {
      const result = await postWebhook(`https://deploy.example.test/redirect?to=${encodeURIComponent(to!)}`, local(host => (host === 'deploy.example.test' ? [PUBLIC] : [CONTAINER])))
      expect(result, to).toEqual({ ok: false, status: 302, error: `The build hook answered with a redirect to ${target}. Update the build hook address to the new one.` })
    }
    expect(dialed.every(address => address === PUBLIC)).toBe(true)
    expect(seen.every(request => request.path.startsWith('/redirect'))).toBe(true)
  })

  it('fails a build on a 301, 302 or 307, saying the scheme and host it points to, never its path or query', async () => {
    const to = 'https://api.vercel.com/v1/integrations/deploy/prj_secret/hook-token?buildCache=false&token=secret'
    for (const status of [301, 302, 307]) {
      const result = await postWebhook(`https://deploy.example.test/redirect/${status}?to=${encodeURIComponent(to)}`, local())
      expect(result, String(status)).toEqual({ ok: false, status, error: 'The build hook answered with a redirect to https://api.vercel.com. Update the build hook address to the new one.' })
      expect(result.error, String(status)).not.toMatch(/prj_secret|hook-token|token=|buildCache|\/v1/)
    }
    // Only the first hop was called: the redirect is never followed.
    expect(seen.map(request => request.path.split('?')[0])).toEqual(['/redirect/301', '/redirect/302', '/redirect/307'])
  })

  it('says a webhook address redirected in a webhook\'s words, not a build hook\'s', async () => {
    expect(await post(`https://deploy.example.test/redirect/301?to=${encodeURIComponent('https://new.example.test/in')}`, { ...local(), redirectMessage: webhookRedirectMessage }))
      .toEqual({ ok: false, status: 301, error: 'The webhook answered with a redirect to https://new.example.test. Update the webhook address to the new one.' })
  })

  it('resolves a relative Location against the hook\'s own address, and says only "a redirect" without one it can read', async () => {
    expect(await postWebhook(`https://deploy.example.test/redirect/308?to=${encodeURIComponent('/moved/secret-token?x=1')}`, local()))
      .toEqual({ ok: false, status: 308, error: 'The build hook answered with a redirect to https://deploy.example.test. Update the build hook address to the new one.' })
    const nowhere = 'The build hook answered with a redirect. Update the build hook address to the new one.'
    expect(await postWebhook('https://deploy.example.test/redirect/302', local())).toEqual({ ok: false, status: 302, error: nowhere })
    for (const to of ['http://[unclosed/path', 'javascript:alert(1)', '   ']) {
      expect(await postWebhook(`https://deploy.example.test/redirect/302?to=${encodeURIComponent(to)}`, local()), to).toEqual({ ok: false, status: 302, error: nowhere })
    }
  })

  it('never reaches an internal address, written as IP or resolved, whatever its path, the site runner\'s /rebuild included', async () => {
    for (const url of ['https://169.254.169.254/latest', 'https://127.0.0.1:4000/', 'https://[::1]/', 'https://10.0.0.5/', 'https://[::ffff:127.0.0.1]/', 'https://10.0.0.5:8081/rebuild']) {
      expect(await postWebhook(url, local()), url).toEqual({ ok: false, status: null, error: INTERNAL })
    }
    for (const url of ['https://deployer.example.test/deploy', 'https://shade-site.example.test/rebuild?token=abc']) {
      expect(await postWebhook(url, local(() => [CONTAINER])), url).toEqual({ ok: false, status: null, error: INTERNAL })
    }
    // The site runner's plain-http /rebuild is not a frontend's build hook: refused like any other http address.
    for (const url of ['http://shade-site:8081/rebuild?token=abc', 'http://10.0.0.5:8081/rebuild']) {
      expect(await postWebhook(url, local(() => [CONTAINER])), url).toEqual({ ok: false, status: null, error: HTTPS })
    }
    expect(dialed).toEqual([])
    expect(seen).toEqual([])
  })

  it('refuses plain http to a public address, other schemes and user names in the address', async () => {
    expect(await postWebhook('http://deploy.example.test/hook', local())).toEqual({ ok: false, status: null, error: HTTPS })
    expect(await postWebhook('file:///etc/passwd', local())).toEqual({ ok: false, status: null, error: HTTPS })
    expect(await postWebhook('https://user:secret@deploy.example.test/hook', local())).toEqual({ ok: false, status: null, error: 'The webhook address is not valid' })
    expect(await postWebhook('not an address', local())).toEqual({ ok: false, status: null, error: 'The webhook address is not valid' })
    expect(await postWebhook('https://gone.example.test/hook', local(() => []))).toEqual({ ok: false, status: null, error: 'The webhook’s host name was not found' })
    expect(dialed).toEqual([])
  })
})

describe('isInternalAddress', () => {
  it('knows private, loopback, link-local and mapped addresses', () => {
    for (const ip of ['10.1.2.3', '172.20.0.1', '192.168.1.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(isInternalAddress(ip), ip).toBe(true)
    for (const ip of ['8.8.8.8', '1.1.1.1', '2001:db8::1']) expect(isInternalAddress(ip), ip).toBe(false)
  })
})
