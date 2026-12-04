import { UNREADY_HEADER } from '../../bootstrap/lifecycle.ts'
import { baseContext } from '../context.ts'
import { bindPrincipal, bindRequestAccount, capabilityActive, forbidden, notFound, moduleActor, serviceUnavailable, matchSocket, rateLimited, SOCKET_LIMITS, accountRolesFor, forModule, type ModuleSocket, type SocketRequest } from '@shadestack/core/services'
import { DEFAULT_USER_RATE_LIMIT, installedModules, isModuleOn, isInstalledModuleOn, REALTIME_TOPIC, routeAuthKind, ACCOUNT_ROUTE_IP_LIMIT, type ModuleAccount } from '@shadestack/core/installed'
import type { Context } from 'hono'
import type { AppEnv } from '../env.ts'
import { PROXY_SECRET_HEADER } from '../client-ip.ts'
import { requestMeta } from '../middleware/auth.ts'
import { applyRateLimit } from '../middleware/protection.ts'
import { requireAccountAbility, signedInAccount } from './modules.ts'

/**
 * The checks before a module's socket opens (decision 0014 point 15.2): the same as for a call to an account route, in this
 * order, so a refused upgrade is an ordinary HTTP answer the page can read: the socket exists and its module, the live
 * feature and capability are on; the page's origin is the site's or another frontend's; the upgrade's rate limits; the
 * signed-in account and their ability; the module's own `topics`; and the open connections of this address. Only then the
 * answer is 204 and the connection is admitted (`admissionOf`): the WebSocket library (http/sockets.ts) accepts it.
 */

/** What an admitted upgrade may do: who, where, and the topics it listens to. */
export interface SocketAdmission {
  plugin: string
  socket: ModuleSocket
  params: Record<string, string>
  topics: string[]
  account?: ModuleAccount
  ip: string
  /** The upgrade's cookie, to ask again whether the account is still signed in. */
  headers: Headers
  /** Gives the address's place back: once, when the connection ends or never opened. */
  release: () => void
}

/** The upgrade requests being handled (a plain request never is), and what each was admitted as. */
const upgrades = new WeakMap<Request, SocketAdmission | null>()

/** Marks `request` as a WebSocket upgrade for the app to answer (http/sockets.ts). */
export function expectUpgrade(request: Request): void {
  upgrades.set(request, null)
}

/** Whether `request` is an upgrade that the socket dispatcher answers. */
export const isUpgrade = (request: Request): boolean => upgrades.has(request)

/** What `request`'s upgrade was admitted as, or null when it was refused. */
export const admissionOf = (request: Request): SocketAdmission | null => upgrades.get(request) ?? null

/** Open connections by address, and by address and socket: this container's, never more than the limits say. */
const open = new Map<string, number>()

/** Takes a place for `key` unless `max` are taken; returns how to give it back. */
function take(key: string, max: number): (() => void) | null {
  const count = open.get(key) ?? 0
  if (count >= max) return null
  open.set(key, count + 1)
  return () => {
    const left = (open.get(key) ?? 1) - 1
    if (left > 0) open.set(key, left)
    else open.delete(key)
  }
}

/** Whether the page asking is on the site's origin or another frontend's (Settings, Other frontends). */
async function fromOurFrontend(c: Context<AppEnv>): Promise<boolean> {
  const origin = c.req.header('origin')
  if (!origin) return false
  const { runtime } = c.var
  if (origin === await runtime.siteOrigin().catch(() => null)) return true
  return (await runtime.frontendOrigins().catch((): string[] => [])).includes(origin)
}

/** The account API's handler for an upgrade request: 204 with the request admitted, or the refusal's ordinary answer. */
export async function socketUpgrade(c: Context<AppEnv>, mountPrefix: string): Promise<Response> {
  const { runtime } = c.var
  c.set('moduleAnswer', { auth: null, method: null })
  if (runtime.lifecycle.stopping) {
    // Nothing was done, so a proxy may try another container (bootstrap/lifecycle.ts).
    c.header(UNREADY_HEADER, 'stopping')
    throw serviceUnavailable({ key: 'api.errors.realtimeUnavailable' }, 'Two-way connections are not available just now')
  }
  const name = c.req.param('name') ?? ''
  const unknown = () => notFound({ key: 'api.errors.unknownModuleRoute' }, 'Unknown plugin route')
  const plugin = installedModules().find(candidate => candidate.name === name)
  const match = plugin ? matchSocket(plugin, c.req.path.slice(`${mountPrefix}/${name}`.length) || '/') : null
  if (!plugin || !match || !isInstalledModuleOn(name) || !isModuleOn('realtime')) throw unknown()
  const { socket, params } = match
  const auth = routeAuthKind(socket)
  // Sockets are the realtime capability, account ones the accounts capability too: while an optional one is skipped, not there.
  const declared = plugin.capabilities
  if (declared?.realtime?.need === 'optional' && !await capabilityActive(runtime, name, 'realtime')) throw unknown()
  if (auth === 'account' && declared?.accounts?.need === 'optional' && !await capabilityActive(runtime, name, 'accounts')) throw unknown()
  c.set('moduleAnswer', { auth, method: 'GET', plugin: name })

  // Another site's page with a visitor's cookie must not open a connection (cross-site WebSocket hijacking).
  if (!await fromOurFrontend(c)) throw forbidden({ key: 'api.errors.otherSitesRefused' }, 'Requests from other sites are refused')

  const limitName = `${name}:socket ${socket.path}`
  const limit = socket.rateLimit ?? (auth === 'account' ? DEFAULT_USER_RATE_LIMIT : undefined)
  if (auth === 'account') await applyRateLimit(c, { ...ACCOUNT_ROUTE_IP_LIMIT, name: `${limitName}:ip` })
  if (limit && limit.key !== 'account') await applyRateLimit(c, { limit: limit.limit, windowMs: limit.windowMs, key: limit.key, name: limitName })

  // The connection outlives this request: no step, so what it reads later is read again (decision 0019 point 8.3).
  const ctx = bindPrincipal(baseContext(runtime, 'api'), moduleActor(name))
  let account: ModuleAccount | undefined
  if (auth === 'account') {
    account = await signedInAccount(c)
    bindRequestAccount(ctx, account.id, name)
    if (limit?.key === 'account') await applyRateLimit(c, { limit: limit.limit, windowMs: limit.windowMs, key: { account: account.id }, name: limitName })
    account = { ...account, roles: await accountRolesFor(ctx, account.id, name) }
    requireAccountAbility(account, socket)
  }

  const ip = requestMeta(c).ip ?? 'unknown'
  const request: SocketRequest = {
    params,
    query: Object.fromEntries(Object.entries(c.req.queries()).map(([key, values]) => [key, values.length === 1 ? values[0]! : values])),
    headers: Object.fromEntries(Object.entries(c.req.header()).filter(([header]) => header !== PROXY_SECRET_HEADER)),
    ip
  }
  if (account) request.account = account
  const topics = [...await socket.topics(forModule(ctx, name), request)]
  if (topics.length > SOCKET_LIMITS.topics || new Set(topics).size !== topics.length || topics.some(topic => typeof topic !== 'string' || !REALTIME_TOPIC.test(topic))) {
    throw new Error(`The plugin socket ${limitName} gave topics that are not at most ${SOCKET_LIMITS.topics} different ones of 1 to 200 letters, digits and :._-`)
  }

  // The last check, so nothing is held when an earlier one refused: one address's open connections in this container.
  const releaseAll = take(ip, SOCKET_LIMITS.perAddress)
  const releaseOwn = releaseAll ? take(`${ip}|${limitName}`, socket.maxConnectionsPerAddress ?? SOCKET_LIMITS.perAddress) : null
  if (!releaseAll || !releaseOwn) {
    releaseAll?.()
    throw rateLimited({ key: 'api.errors.tooManyConnections' }, 'Too many connections are open from this address')
  }
  let released = false
  const headers = new Headers()
  const cookie = c.req.header('cookie')
  if (cookie) headers.set('cookie', cookie)
  upgrades.set(c.req.raw, {
    plugin: name,
    socket,
    params,
    topics,
    ...(account ? { account } : {}),
    ip,
    headers,
    release: () => {
      if (released) return
      released = true
      releaseAll()
      releaseOwn()
    }
  })
  return new Response(null, { status: 204 })
}
