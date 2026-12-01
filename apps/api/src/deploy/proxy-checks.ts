import { request as requestHttp } from 'node:http'
import { request } from 'node:https'
import { connect as connectTls } from 'node:tls'
import { PROXY_HEALTH_PATH } from './routes.ts'

/**
 * The doctor's checks of the proxy in front of SHADE: each domain's certificate, each domain answering
 * through the proxy, the readiness answer through it, and the proxy's own API out of reach. `shade doctor` points them at
 * Caddy on the compose network (`--proxy caddy:8443`), naming each domain as a browser does (SNI and Host), so they
 * need no DNS and no way out of the server; on another host give the proxy's address (`--proxy admin.example.com:443`).
 * Read only, like the rest of the doctor.
 */

export type ProxyCheckStatus = 'ok' | 'warning' | 'failed'
export interface ProxyCheck { name: string, status: ProxyCheckStatus, message: string }

/** A certificate must be valid for at least this long: Caddy renews with a third of the lifetime left (about 30 days of 90), so less means renewing fails. */
export const CERTIFICATE_MIN_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
const TIMEOUT_MS = 5000

export interface Certificate {
  /** Whether it is trusted for the domain; why not, when it isn't. */
  authorized: boolean
  error?: string
  validTo?: Date
}

export interface ProxyProbes {
  /** The certificate the proxy at host:port presents for `domain`. */
  certificate: (host: string, port: number, domain: string) => Promise<Certificate>
  /** A GET of `path` on `domain` through the proxy at host:port: the status and the start of the body. */
  get: (host: string, port: number, domain: string, path: string) => Promise<{ status: number, body: string }>
  /** A plain-HTTP GET of `path` at host:port (a proxy's admin API, which is never https): the status and the start of the body. */
  plain: (host: string, port: number, path: string) => Promise<{ status: number, body: string }>
  now: () => Date
}

/** `host:port`, the proxy's address. */
export function parseProxy(value: string): { host: string, port: number } {
  const match = /^([a-z0-9.-]+):(\d{1,5})$/i.exec(value.trim())
  const port = Number(match?.[2])
  if (!match || port < 1 || port > 65535) throw new Error(`--proxy must be host:port (caddy:8443), not "${value}"`)
  return { host: match[1]!, port }
}

/** The domains SHADE answers on, from its addresses: the API's, the admin's and the account API's (the site's), over https. */
export function proxyDomains(env: NodeJS.ProcessEnv): string[] {
  const hosts = ['SHADE_API_URL', 'SHADE_ADMIN_URL', 'SHADE_ACCOUNT_URL'].flatMap((name) => {
    try {
      const url = new URL(env[name] ?? '')
      return url.protocol === 'https:' ? [url.hostname] : []
    } catch {
      return []
    }
  })
  return [...new Set(hosts)]
}

const check = (name: string, status: ProxyCheckStatus, message: string): ProxyCheck => ({ name, status, message })
const reason = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function proxyChecks(env: NodeJS.ProcessEnv, proxy: { host: string, port: number }, probes: ProxyProbes): Promise<ProxyCheck[]> {
  const domains = proxyDomains(env)
  if (!domains.length) {
    return [check('proxy', 'failed', 'Not tried: none of SHADE_API_URL, SHADE_ADMIN_URL and SHADE_ACCOUNT_URL is an https address, so no domain goes through a proxy.')]
  }
  const api = new URL(env.SHADE_API_URL ?? '').hostname || domains[0]!
  return [
    await certificatesCheck(domains, proxy, probes),
    await domainsCheck(domains, proxy, probes),
    await healthCheck(api, proxy, probes),
    await proxyApiCheck(api, proxy, probes)
  ]
}

async function certificatesCheck(domains: string[], { host, port }: { host: string, port: number }, probes: ProxyProbes): Promise<ProxyCheck> {
  const problems: string[] = []
  const soonest: string[] = []
  for (const domain of domains) {
    try {
      const certificate = await probes.certificate(host, port, domain)
      if (!certificate.authorized) {
        problems.push(`${domain}: not trusted (${certificate.error ?? 'unknown reason'})`)
        continue
      }
      const days = certificate.validTo ? Math.floor((certificate.validTo.getTime() - probes.now().getTime()) / DAY_MS) : 0
      if (days < CERTIFICATE_MIN_DAYS) problems.push(`${domain}: expires in ${days} days`)
      else soonest.push(`${domain} (${days} days)`)
    } catch (error) {
      problems.push(`${domain}: ${reason(error)}`)
    }
  }
  if (problems.length) {
    return check('proxy-certificates', 'failed', `${problems.join('; ')}. A certificate must be trusted and valid for ${CERTIFICATE_MIN_DAYS} days more: `
      + 'check that the domain\'s DNS points at this server and port 80 is open, and read the proxy\'s log (docker compose logs caddy).')
  }
  return check('proxy-certificates', 'ok', `Trusted and valid for ${CERTIFICATE_MIN_DAYS} days or more: ${soonest.join(', ')}.`)
}

async function domainsCheck(domains: string[], { host, port }: { host: string, port: number }, probes: ProxyProbes): Promise<ProxyCheck> {
  const problems: string[] = []
  for (const domain of domains) {
    try {
      const { status } = await probes.get(host, port, domain, '/')
      if (status >= 500) problems.push(`${domain} answered ${status}`)
    } catch (error) {
      problems.push(`${domain}: ${reason(error)}`)
    }
  }
  if (problems.length) return check('proxy-domains', 'failed', `${problems.join('; ')} through the proxy: is the container behind it running (the site's is yours, in compose.override.yml)?`)
  return check('proxy-domains', 'ok', `Each domain answers through the proxy: ${domains.join(', ')}.`)
}

async function healthCheck(api: string, { host, port }: { host: string, port: number }, probes: ProxyProbes): Promise<ProxyCheck> {
  try {
    const { status } = await probes.get(host, port, api, PROXY_HEALTH_PATH)
    if (status === 200) return check('proxy-health', 'ok', `${api}${PROXY_HEALTH_PATH} answers 200 through the proxy.`)
    return check('proxy-health', 'failed', `${api}${PROXY_HEALTH_PATH} answers ${status} through the proxy: the admin container is not ready (docker compose ps).`)
  } catch (error) {
    return check('proxy-health', 'failed', `${api}${PROXY_HEALTH_PATH} does not answer through the proxy: ${reason(error)}`)
  }
}

/**
 * Caddy's admin API answers `/config/` with its whole configuration, on port 2019 by default; Traefik's answers
 * `/api/rawdata` with its routers, on its own domains and on 8080 beside its dashboard (Coolify's proxy is Traefik
 * unless it runs Caddy). None may be reachable.
 */
async function proxyApiCheck(api: string, { host, port }: { host: string, port: number }, probes: ProxyProbes): Promise<ProxyCheck> {
  const exposed: string[] = []
  try {
    const { status, body } = await probes.plain(host, 2019, '/config/')
    if (status === 200 && body.length > 0) exposed.push(`${host}:2019/config/ answers with the proxy's configuration (Caddy's admin API)`)
  } catch {
    // Nothing answered: nothing exposed there.
  }
  try {
    const { status, body } = await probes.get(host, port, api, '/api/rawdata')
    if (status === 200 && body.includes('"routers"')) exposed.push(`${api}/api/rawdata answers with the proxy's routers`)
  } catch {
    // Nothing answered: nothing exposed there.
  }
  try {
    const { status, body } = await probes.plain(host, 8080, '/api/rawdata')
    if (status === 200 && body.includes('"routers"')) exposed.push(`${host}:8080/api/rawdata answers with the proxy's routers (Traefik's dashboard port)`)
  } catch {
    // Nothing answered: nothing exposed there.
  }
  if (exposed.length) {
    return check('proxy-api', 'failed', `${exposed.join('; ')}: keep the proxy's API and dashboard off the network (Caddy: \`admin unix//run/caddy/admin.sock\`; Traefik: no api section).`)
  }
  return check('proxy-api', 'ok', 'The proxy\'s API and dashboard are out of reach.')
}

/** What `shade doctor` says of the server's clock: only the host can tell whether it is synchronised. */
export function clockCheck(state: string): ProxyCheck {
  if (state === 'synced') return check('clock', 'ok', 'The server\'s clock is synchronised (NTP).')
  if (state === 'unsynced') {
    return check('clock', 'warning', 'The server\'s clock is not synchronised: certificates, two-factor codes and sessions depend on it. '
      + 'Switch time synchronisation on (timedatectl set-ntp true).')
  }
  return check('clock', 'warning', 'Could not tell whether the server\'s clock is synchronised (no timedatectl): check that NTP runs.')
}

/** The real probes, over the network. */
export const networkProbes: ProxyProbes = {
  certificate: (host, port, domain) => new Promise((resolve, reject) => {
    // Not verifying on connect is the point: the check reads the certificate and reports `authorized` itself.
    // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
    const socket = connectTls({ host, port, servername: domain, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
      const peer = socket.getPeerCertificate()
      const validTo = peer.valid_to ? new Date(peer.valid_to) : undefined
      resolve({ authorized: socket.authorized, ...socket.authorizationError ? { error: String(socket.authorizationError) } : {}, ...validTo ? { validTo } : {} })
      socket.end()
    })
    socket.on('timeout', () => socket.destroy(new Error('no answer within 5 seconds')))
    socket.on('error', reject)
  }),
  get: (host, port, domain, path) => new Promise((resolve, reject) => {
    // The certificate is the certificates check's: this one is about routing, so it answers either way.
    // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
    const req = request({ host, port, servername: domain, path, headers: { host: domain }, rejectUnauthorized: false, timeout: TIMEOUT_MS }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        if (body.length < 4096) body += chunk
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('timeout', () => req.destroy(new Error('no answer within 5 seconds')))
    req.on('error', reject)
    req.end()
  }),
  plain: (host, port, path) => new Promise((resolve, reject) => {
    const req = requestHttp({ host, port, path, timeout: 2000 }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        if (body.length < 4096) body += chunk
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('timeout', () => req.destroy(new Error('no answer within 2 seconds')))
    req.on('error', reject)
    req.end()
  }),
  now: () => new Date()
}
