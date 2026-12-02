import { Hono } from 'hono'
import { captureLog } from '../testing/log.ts'
import { describe, expect, it } from 'vitest'
import { INTERNAL_NETWORKS } from '@shadestack/core/testing'
import { clientIp, proxiedClientIp, rateLimitSubject, sameSecret } from '../../src/http/client-ip.ts'
import { requestMeta } from '../../src/http/middleware/auth.ts'
import type { AppEnv } from '../../src/http/env.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'

describe('clientIp', () => {
  it('takes the address our proxy appended, not what the visitor wrote', () => {
    // A reverse proxy on the Docker network appended the visitor (203.0.113.7) after a made-up entry.
    expect(clientIp('1.2.3.4, 203.0.113.7', '10.0.1.5')).toBe('203.0.113.7')
    // Through the site's Caddy as well: Traefik and Caddy are internal.
    expect(clientIp('203.0.113.7, 10.0.1.3', '10.0.1.9')).toBe('203.0.113.7')
    expect(clientIp('2001:db8::1, fd00::2', '::ffff:10.0.0.2')).toBe('2001:db8::1')
  })

  it('reads an IPv4-mapped address in hex as well, and an internal one as internal', () => {
    expect(clientIp('::ffff:cb00:7107', '10.0.1.5')).toBe('::ffff:cb00:7107')
    // ::ffff:a00:105 is 10.0.1.5: our own proxy, so the address before it is the visitor.
    expect(clientIp('203.0.113.7, ::ffff:a00:105', '10.0.1.9')).toBe('203.0.113.7')
  })

  it('passes the same proxies as Better Auth (INTERNAL_NETWORKS), and only those', () => {
    for (const network of INTERNAL_NETWORKS) expect(clientIp(`203.0.113.7, ${network.split('/')[0]}`, undefined), network).toBe('203.0.113.7')
    // Not in the list: the visitor, as Better Auth sees it too.
    expect(clientIp('203.0.113.7, 0.0.0.0', undefined)).toBe('0.0.0.0')
    expect(clientIp('203.0.113.7, ::', undefined)).toBe('::')
  })

  it('falls back to the connection, and to the leftmost address inside the network', () => {
    expect(clientIp(undefined, '198.51.100.2')).toBe('198.51.100.2')
    expect(clientIp('192.168.1.20', '127.0.0.1')).toBe('192.168.1.20')
    expect(clientIp('not-an-ip, also bad', undefined)).toBeNull()
  })
})

describe('rateLimitSubject', () => {
  it('counts an IPv6 address by its /64 network, however it is written', () => {
    expect(rateLimitSubject('2001:db8:aa:bb:1:2:3:4')).toBe('2001:db8:aa:bb::/64')
    expect(rateLimitSubject('2001:DB8:aa:bb::9')).toBe('2001:db8:aa:bb::/64')
    expect(rateLimitSubject('2001:0db8:00aa:00bb:ffff::1')).toBe('2001:db8:aa:bb::/64')
    expect(rateLimitSubject('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(rateLimitSubject('::1')).toBe('0:0:0:0::/64')
    expect(rateLimitSubject('::ffff:1.2.3.4')).toBe('1.2.3.4')
  })

  it('keeps an IPv4 address as it is', () => {
    expect(rateLimitSubject('203.0.113.7')).toBe('203.0.113.7')
    expect(rateLimitSubject(' 203.0.113.7 ')).toBe('203.0.113.7')
  })

  it('counts every address of one /64 as one, and the next /64 apart (decision 0010)', () => {
    const subjects = ['2001:db8:1:2::a', '2001:db8:1:2::b', '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0DB8:0001:0002:0:0:0:1', '2001:db8:1:2::1.2.3.4']
    expect(new Set(subjects.map(rateLimitSubject))).toEqual(new Set(['2001:db8:1:2::/64']))
    expect(rateLimitSubject('2001:db8:1:3::a')).toBe('2001:db8:1:3::/64')
    expect(rateLimitSubject('2001:db8:1::2:3')).toBe('2001:db8:1:0::/64')
    // A zone index names the interface, not another address.
    expect(rateLimitSubject('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  })

  it('counts an IPv4-mapped IPv6 address as the IPv4 address it carries, however it is written', () => {
    for (const mapped of ['::ffff:203.0.113.7', '::FFFF:203.0.113.7', '::ffff:cb00:7107', '0:0:0:0:0:ffff:cb00:7107', '0000:0000:0000:0000:0000:ffff:203.0.113.7']) {
      expect(rateLimitSubject(mapped), mapped).toBe('203.0.113.7')
    }
    // Other addresses with an IPv4 tail are IPv6 networks (NAT64 here): counted by their /64.
    expect(rateLimitSubject('64:ff9b::203.0.113.7')).toBe('64:ff9b:0:0::/64')
  })
})

describe('a static host\'s proxy (SHADE_PROXY_SECRET)', () => {
  const secret = 'test-proxy-secret-0123456789abcdef'

  it('compares the secret whole, whatever its length', () => {
    expect(sameSecret(secret, secret)).toBe(true)
    expect(sameSecret(secret, `${secret}x`)).toBe(false)
    expect(sameSecret(secret, secret.slice(0, -1))).toBe(false)
    expect(sameSecret(secret, '')).toBe(false)
  })

  it('takes the visitor the proxy names only with the right secret, and only one valid address', () => {
    expect(proxiedClientIp(secret, secret, '203.0.113.7')).toEqual({ verdict: 'trusted', ip: '203.0.113.7' })
    expect(proxiedClientIp(secret, secret, ' 2001:db8::1 ')).toEqual({ verdict: 'trusted', ip: '2001:db8::1' })
    expect(proxiedClientIp(secret, 'wrong', '203.0.113.7')).toEqual({ verdict: 'refused', ip: null })
    expect(proxiedClientIp(secret, undefined, '203.0.113.7')).toEqual({ verdict: 'absent', ip: null })
    // Not set here: a sent secret never matches, not even an empty one.
    expect(proxiedClientIp('', '', '203.0.113.7')).toEqual({ verdict: 'refused', ip: null })
    expect(proxiedClientIp('', secret, '203.0.113.7')).toEqual({ verdict: 'refused', ip: null })
    // A list or no address: as if nothing was said.
    expect(proxiedClientIp(secret, secret, '203.0.113.7, 198.51.100.1')).toEqual({ verdict: 'absent', ip: null })
    expect(proxiedClientIp(secret, secret, undefined)).toEqual({ verdict: 'absent', ip: null })
  })

  /** What `requestMeta` makes of a request on an API with `configured` as its secret. */
  async function ipOf(configured: string, headers: Record<string, string>): Promise<string | null> {
    const runtime = { config: { SHADE_PROXY_SECRET: configured } } as unknown as Runtime
    const app = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .get('/', c => c.json({ ip: requestMeta(c).ip }))
    return ((await (await app.request('/', { headers })).json()) as { ip: string | null }).ip
  }

  it('counts the visitor the proxy names, and ignores the header without the secret', async () => {
    const logged = captureLog()
    const viaHost = { 'x-forwarded-for': '198.51.100.50' } // Cloudflare's address, as the API's own proxy appended it
    expect(await ipOf(secret, { ...viaHost, 'x-shade-proxy-secret': secret, 'x-shade-client-ip': '203.0.113.7' })).toBe('203.0.113.7')
    // A visitor who writes the headers without the secret, or with a wrong one: the connecting address, as before.
    expect(await ipOf(secret, { ...viaHost, 'x-shade-client-ip': '203.0.113.7' })).toBe('198.51.100.50')
    expect(await ipOf(secret, { ...viaHost, 'x-shade-proxy-secret': 'guess', 'x-shade-client-ip': '203.0.113.7' })).toBe('198.51.100.50')
    // Without the setting nothing changes, whatever is sent.
    expect(await ipOf('', { ...viaHost, 'x-shade-proxy-secret': secret, 'x-shade-client-ip': '203.0.113.7' })).toBe('198.51.100.50')
    // The wrong secret is said once per process, not per request.
    logged.restore()
    expect(logged.lines).toHaveLength(1)
    expect(String(logged.lines[0]!.msg)).toContain('SHADE_PROXY_SECRET')
  })
})

describe('requestMeta user agent', () => {
  it('records the browser\'s User-Agent header, and null without one', async () => {
    const runtime = { config: { SHADE_PROXY_SECRET: '' } } as unknown as Runtime
    const app = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('runtime', runtime)
        await next()
      })
      .get('/', c => c.json({ userAgent: requestMeta(c).userAgent }))
    const agent = async (headers: Record<string, string>) => ((await (await app.request('/', { headers })).json()) as { userAgent: string | null }).userAgent
    expect(await agent({ 'user-agent': 'Mozilla/5.0 Firefox/131.0' })).toBe('Mozilla/5.0 Firefox/131.0')
    expect(await agent({})).toBeNull()
  })
})
