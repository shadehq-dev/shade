import { describe, expect, it } from 'vitest'
import { clientIp, rateLimitSubject } from './client-ip'

describe('clientIp', () => {
  it('takes the address our proxy appended, not what the visitor wrote', () => {
    // Coolify's Traefik on the Docker network appended the visitor (203.0.113.7) after a made-up entry.
    expect(clientIp('1.2.3.4, 203.0.113.7', '10.0.1.5')).toBe('203.0.113.7')
    // Through the site's Caddy as well: Traefik and Caddy are internal.
    expect(clientIp('203.0.113.7, 10.0.1.3', '10.0.1.9')).toBe('203.0.113.7')
    expect(clientIp('2001:db8::1, fd00::2', '::ffff:10.0.0.2')).toBe('2001:db8::1')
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
  })
})
