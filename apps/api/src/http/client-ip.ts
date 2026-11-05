import { createHash, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

/** Addresses of our own network: the proxies in front of the API (a reverse proxy, the site's Caddy) live here. */
function isInternal(ip: string): boolean {
  const address = unmapped(ip)
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number) as [number, number]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0
  }
  return address === '::1' || address === '::' || /^f[cd]/.test(address) || /^fe[89ab]/.test(address)
}

/**
 * The visitor's IP from `X-Forwarded-For` and the connection's address. Proxies append the address they received a
 * request from, so the chain is read from the right: the first address that is not one of our own (internal)
 * proxies is the visitor. Whatever a visitor writes in the header itself ends up further left and is ignored, so it
 * cannot choose its own "IP" to get around per-IP limits. When everything is internal (development, a request from
 * inside the network), the leftmost valid address is used.
 */
export function clientIp(forwardedFor: string | undefined, remote: string | undefined): string | null {
  const chain = [...(forwardedFor ?? '').split(',').map(part => part.trim()).filter(isAddress), ...(remote && isAddress(remote) ? [remote] : [])]
  for (let index = chain.length - 1; index >= 0; index--) {
    if (!isInternal(chain[index]!)) return chain[index]!
  }
  return chain[0] ?? null
}

/**
 * A static host's proxy (the site on Cloudflare Pages or Netlify, shade-docs: Hosting the site on Cloudflare Pages
 * or Netlify) reaches the API from the host's own addresses, so every visitor would share one per-IP budget. With
 * `SHADE_PROXY_SECRET` set, a request that carries the same secret in `X-Shade-Proxy-Secret` may say who the visitor
 * is in `X-Shade-Client-Ip`: one address, set by the proxy (from Cloudflare's `CF-Connecting-IP` or Netlify's
 * `context.ip`; it drops whatever the visitor sent under either name). Without the setting, or with a wrong or
 * missing secret, the header is ignored and `clientIp` decides as before.
 */
export const PROXY_SECRET_HEADER = 'x-shade-proxy-secret'
export const PROXY_CLIENT_HEADER = 'x-shade-client-ip'

/** Whether `sent` is `secret`, compared in constant time (as digests, so the length is not compared either). */
export function sameSecret(secret: string, sent: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(secret), digest(sent))
}

/**
 * What a static host's proxy says about the visitor: `trusted` with the address when the secret matches and the
 * address is one valid IP; `refused` when a secret was sent that does not match (or none is set here); `absent`
 * when no secret was sent.
 */
export function proxiedClientIp(secret: string, sentSecret: string | undefined, sentClient: string | undefined):
  { verdict: 'trusted', ip: string } | { verdict: 'refused' | 'absent', ip: null } {
  if (sentSecret === undefined) return { verdict: 'absent', ip: null }
  if (!secret || !sameSecret(secret, sentSecret)) return { verdict: 'refused', ip: null }
  const ip = sentClient?.trim()
  return ip && isAddress(ip) ? { verdict: 'trusted', ip } : { verdict: 'absent', ip: null }
}

/**
 * What per-IP rate limits count: an IPv4 address as it is, an IPv6 address by its /64 network. One connection often
 * holds a whole /64 (2^64 addresses), so counting single IPv6 addresses would let a client pick a fresh one for every
 * request (Better Auth's own limiter had that bug, GHSA-p6v2-xcpg-h6xw; SHADE's limits stay in front of it, decision
 * 0006). An IPv4-mapped IPv6 address (`::ffff:203.0.113.7`, or `::ffff:cb00:7107` in hex) counts as the IPv4 address
 * it carries, so one client never has two budgets.
 */
export function rateLimitSubject(ip: string): string {
  const address = unmapped(ip)
  if (isIP(address) !== 6) return address
  return `${ipv6Groups(address).slice(0, 4).map(group => group.toString(16)).join(':')}::/64`
}

const isAddress = (part: string) => isIP(part) > 0 || isIP(part.replace(/^::ffff:/i, '')) > 0

/**
 * An address in lower case without a zone index (`%eth0`), and an IPv4-mapped IPv6 address (`::ffff:203.0.113.7`,
 * `::ffff:cb00:7107`) as the IPv4 address it carries.
 */
function unmapped(ip: string): string {
  const address = ip.trim().toLowerCase().replace(/%.*$/, '')
  const bare = address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
  if (isIP(bare) !== 6) return bare
  const groups = ipv6Groups(bare)
  if (!groups.slice(0, 5).every(group => group === 0) || groups[5] !== 0xffff) return bare
  const [high, low] = [groups[6]!, groups[7]!]
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
}

/** The eight 16-bit groups of a valid IPv6 address, `::` filled in and an embedded IPv4 tail as two groups. */
function ipv6Groups(address: string): number[] {
  const parse = (part: string) => (part ? part.split(':') : []).flatMap((group) => {
    if (!group.includes('.')) return [Number.parseInt(group, 16)]
    const [a, b, c, d] = group.split('.').map(Number) as [number, number, number, number]
    return [(a << 8) | b, (c << 8) | d]
  })
  if (!address.includes('::')) return parse(address)
  const [head = '', tail = ''] = address.split('::')
  const left = parse(head)
  const right = parse(tail)
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right]
}
