import { isIP } from 'node:net'

/** Addresses of our own network: the proxies in front of the API (Coolify's Traefik, the site's Caddy) live here. */
function isInternal(ip: string): boolean {
  const address = ip.toLowerCase().replace(/^::ffff:/, '')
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
  const chain = [...(forwardedFor ?? '').split(',').map(part => part.trim()).filter(part => isIP(part.replace(/^::ffff:/i, '')) > 0), ...(remote && isIP(remote.replace(/^::ffff:/i, '')) ? [remote] : [])]
  for (let index = chain.length - 1; index >= 0; index--) {
    if (!isInternal(chain[index]!)) return chain[index]!
  }
  return chain[0] ?? null
}
