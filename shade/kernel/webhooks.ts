import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { INTERNAL_NETWORKS } from './internal-networks'

/*
 * Calling a webhook an admin entered (deploy webhooks). Redirects are not followed (a public address could send the
 * call on to an internal one), and what is kept of a failure is the status only, never the other side's text.
 */

const internal = new BlockList()
for (const network of [...INTERNAL_NETWORKS, '0.0.0.0/8', '100.64.0.0/10', '::/128']) {
  const [address, prefix] = network.split('/') as [string, string]
  internal.addSubnet(address, Number(prefix), isIP(address) === 6 ? 'ipv6' : 'ipv4')
}

/** Whether an IP address is in our own network (loopback, private, link-local, carrier-grade NAT). */
export function isInternalAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) return internal.check(mapped[1]!, 'ipv4')
  return internal.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}

export interface WebhookResult {
  ok: boolean
  status: number | null
  /** Why it failed, in SHADE's words; null when it worked. */
  error: string | null
}

export interface WebhookOptions {
  /**
   * False: refuse addresses that resolve into our own network (other frontends' webhooks). `'rebuild'`: the site's
   * deploy webhook (Settings), which may be internal only when its path is exactly `/rebuild` (shade-site's runner
   * listens there on its own network, shade-docs: content/1.getting-started/3.self-hosting.md); with any other path it
   * must be a public address too.
   */
  allowInternal: false | 'rebuild'
  fetch?: typeof fetch
  /** Resolves a host name to its addresses (tests). */
  resolve?: (host: string) => Promise<string[]>
}

const resolveHost = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map(entry => entry.address)

/** POSTs to `url` (10 seconds); never throws. */
export async function postWebhook(url: string, options: WebhookOptions): Promise<WebhookResult> {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return { ok: false, status: null, error: 'The webhook address is not valid' }
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return { ok: false, status: null, error: 'The webhook address must start with https://' }
  if (!(options.allowInternal === 'rebuild' && target.pathname === '/rebuild')) {
    const host = target.hostname.replace(/^\[|\]$/g, '')
    let addresses: string[]
    try {
      addresses = isIP(host) ? [host] : await (options.resolve ?? resolveHost)(host)
    } catch {
      return { ok: false, status: null, error: 'The webhook’s host name was not found' }
    }
    if (!addresses.length || addresses.some(isInternalAddress)) return { ok: false, status: null, error: 'The webhook points into the server’s own network, which is not allowed here' }
  }
  try {
    const response = await (options.fetch ?? globalThis.fetch)(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    await response.body?.cancel().catch(() => {})
    if (response.status >= 300 && response.status < 400) return { ok: false, status: response.status, error: `The webhook answered with a redirect (${response.status}), which is not followed` }
    return response.ok ? { ok: true, status: response.status, error: null } : { ok: false, status: response.status, error: `The webhook answered ${response.status}` }
  } catch (error) {
    return { ok: false, status: null, error: error instanceof Error && error.name === 'TimeoutError' ? 'The webhook did not answer within 10 seconds' : 'The webhook could not be reached' }
  }
}

/**
 * The deploy webhook as the admin shows it: its origin and a mask (`https://host/••••••••`), because the rest usually
 * holds a secret token. Sending this value back keeps the stored URL.
 */
export function maskWebhook(url: string | null): string | null {
  if (!url) return null
  try {
    return `${new URL(url).origin}/••••••••`
  } catch {
    return '••••••••'
  }
}

/** Whether a webhook sent back is the mask `maskWebhook` showed: then the stored URL stays. */
export function isMaskedWebhook(url: unknown): boolean {
  return typeof url === 'string' && url.endsWith('••••••••')
}
