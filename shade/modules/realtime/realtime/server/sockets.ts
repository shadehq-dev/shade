import * as z from 'zod'
import { afterCommit, type ServiceContext } from '../../../../kernel/context.ts'
import { forbidden, serviceUnavailable, validation } from '../../../../kernel/errors.ts'
import { installedModuleOf, requireCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { REALTIME_TOPIC, routeAuthKind, routeAccountAbility, type ModuleRequest, type ModuleAccount, type ShadeModule } from '../../../../kernel/modules/define.ts'
import { installedModules, matchPath, rateLimitProblems } from '../../../../kernel/modules/loader.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import type { ShadeChannel } from '../../../../kernel/ports.ts'
import { abilityRef, isList, isPlainObject, accountRoleAbilities, accountRolesOf } from '../../../../kernel/modules/account-roles.ts'
import { recordError } from '../../../errors/errors/server/index.ts'
import { eventTopicsOf, type RealtimeEventTopics } from './event-topics.ts'

/**
 * Two-way connections with visitors (decision 0014 point 15), realtime's sockets channel (decision 0002 point 9.1): a
 * trusted module's manifest part `realtime` declares `sockets`, WebSocket
 * routes under `/api/v1/account/<module>/…`, served by the public container role (`apps/api/src/http/sockets.ts`, the
 * only place that knows the WebSocket library). A visitor's page sends `{ type, data }` messages, each checked against
 * the schema its type declares; the module's `message` handler runs per message, and `sendRealtimeMessage` sends to a
 * topic, which every container passes on to its own connections through Redis.
 */

/** What a connection may do and how long it lives (decision 0014 points 15.3 and 15.5). */
export const SOCKET_LIMITS = {
  /** A message in either direction, as JSON text, in bytes. */
  messageBytes: 64 * 1024,
  /** Messages a connection may send a second; a module may set lower. */
  perSecond: 20,
  /** Open connections one address keeps in one container; a module may set lower for its socket. */
  perAddress: 10,
  /** A connection closes after this long; the browser opens a new one through the checks again. */
  lifetimeMs: 30 * 60_000,
  /** How often an open connection checks the visitor, the ability and the switches. */
  recheckMs: 15_000,
  /** Topics one connection listens to. */
  topics: 20,
  /** Sockets one module declares, and message types one socket declares. */
  sockets: 20,
  messageTypes: 50
} as const

/** How a connection ends (the WebSocket close code a page sees): reconnect after 1001, not after 4403 or 4404. */
export const SOCKET_CLOSE = {
  /** The module closed it. */
  normal: 1000,
  /** Lifetime over, or this container is stopping: open a new connection (it goes through the checks again). */
  goingAway: 1001,
  /** An invalid message or a flood. */
  violation: 1008,
  /** A message that is not text. */
  notText: 1003,
  /** A message that is not JSON of the shape its type declares. */
  invalid: 1007,
  /** The module's handler failed, or Redis cannot deliver. */
  failed: 1011,
  /** The connection cannot keep up with what is sent to it. */
  tooSlow: 1013,
  /** The visitor signed out or lost the ability. */
  notAllowed: 4403,
  /** The module, its realtime capability or the realtime feature was switched off. */
  off: 4404
} as const

/** A message's or a topic's type name: letters, digits and `_.:-`, 1 to 40, starting with a letter. */
export const SOCKET_TYPE = /^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/

/** What a socket's `topics` and `message` get to know of the request that opened the connection. */
export type SocketRequest = Pick<ModuleRequest, 'params' | 'query' | 'headers' | 'ip' | 'account'>

/** One message from the visitor: its type, its `data` as that type's schema parsed it, and who sent it. */
export interface SocketMessage {
  type: string
  data: unknown
  /** The path's `:params` of the connection. */
  params: Record<string, string>
  /** Whoever signed in (account sockets), with their roles as they are now. */
  account?: ModuleAccount
}

/** The connection a message came from. */
export interface SocketConnection {
  /** Sends one message to this connection only (a reply); at most 64 KB of JSON. */
  send: (type: string, data?: unknown) => void
  /** Closes the connection (the page may open a new one). */
  close: () => void
}

/** A module's WebSocket route (`realtime.sockets` in the manifest, decision 0014 point 15). */
export interface ModuleSocket {
  /** Under `/api/v1/account/<module>`, as a route's: `/rooms/:room`. */
  path: string
  /**
   * Who may connect, as an account route's `auth`: `'public'` (anyone on a frontend), `'account'` (someone signed in) or
   * `{ account: '<ability>' }` (one of the module's own abilities). Checked before the connection opens, and again
   * every 15 seconds while it is open.
   */
  auth: 'public' | 'account' | { account: string }
  /** The limit on opening connections, as a route's; a public socket must declare one (per IP). Account sockets get 60 a minute per account. */
  rateLimit?: { limit: number, windowMs: number, key: 'ip' | 'account' }
  /**
   * The messages a visitor may send: each type with the schema of its `data`. A message of another type, or whose
   * `data` does not fit, closes the connection.
   */
  messages: Readonly<Record<string, z.ZodType>>
  /** At most this many messages a second per connection, 1 to 20 (default 20). */
  maxMessagesPerSecond?: number
  /** At most this many open connections per address in one container for this socket, 1 to 10 (default 10). */
  maxConnectionsPerAddress?: number
  /**
   * The topics the connection listens to (`room:<id>`, `account:<id>`: 1 to 200 letters, digits and `:._-`, at most 20),
   * decided before the connection opens, as the module's own actor. Throw to refuse it: the visitor gets the error as
   * an ordinary HTTP answer. What `sendRealtimeMessage` sends to these topics reaches the connection.
   */
  topics: (ctx: ServiceContext, request: SocketRequest) => readonly string[] | Promise<readonly string[]>
  /**
   * Runs per message, as the module's own actor with the account on `message.account` (the audit log as for a route call);
   * messages of one connection run one after the other. A `ShadeError` it throws goes back to the visitor as an
   * `error` message; any other error closes the connection and goes to the error log.
   */
  message: (ctx: ServiceContext, message: SocketMessage, connection: SocketConnection) => Promise<void> | void
}

/** The manifest part `realtime` (decision 0002 point 9.1): realtime's sockets channel. */
export interface ModuleRealtime {
  /**
   * Two-way connections with visitors (decision 0014 point 15), trusted modules only: WebSocket routes under
   * `/api/v1/account/<module>/…` with a schema per message type. Needs the `realtime` capability (the consent lists each
   * socket apart from the routes' updates); an untrusted module with this part is refused.
   */
  sockets?: readonly ModuleSocket[]
  /**
   * Events that change the answers of its routes (decision 0014): each event's name with the topics it changes
   * (`event => `order:${event.subject.id}``), told to the pages that keep them right after the event's change commits.
   */
  events?: Record<string, RealtimeEventTopics>
}

declare module '../../../../kernel/modules/define' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- an augmentation repeats the interface's type parameters
  interface ShadeModule<N extends string = string> {
    /** Realtime's sockets channel (decision 0002 point 9.1); the updates channel is a route's own `realtime`. */
    realtime?: ModuleRealtime
  }
}

/** The module's sockets: `realtime.sockets`, or none. */
export function socketsOf(plugin: ShadeModule): readonly ModuleSocket[] {
  const sockets = isPlainObject(plugin.realtime) ? plugin.realtime.sockets : undefined
  return isList(sockets) ? sockets as readonly ModuleSocket[] : []
}

/** The channel of a module's socket topic between containers. */
export function socketChannel(plugin: string, topic: string): ShadeChannel {
  return `socket:${plugin}:${topic}`
}

const encoder = new TextEncoder()

/**
 * A message as it goes out: `{"type":…,"data":…}` as JSON text of at most 64 KB. VALIDATION when the type is not a
 * type name or the data is not JSON or too big.
 */
export function socketEnvelope(type: string, data?: unknown): string {
  if (!SOCKET_TYPE.test(type)) throw validation({ key: 'realtime.errors.socketType' }, 'A socket message type is 1 to 40 letters, digits and _.:-, starting with a letter')
  let text: string | undefined
  try {
    text = JSON.stringify(data === undefined ? { type } : { type, data })
  } catch {
    text = undefined
  }
  if (text === undefined) throw validation({ key: 'realtime.errors.socketData' }, 'A socket message is JSON')
  if (encoder.encode(text).length > SOCKET_LIMITS.messageBytes) throw validation({ key: 'realtime.errors.socketTooBig' }, 'A socket message is at most 64 KB')
  return text
}

/**
 * Sends a message to the connections listening to `topic` of the module's sockets, in every container (through Redis):
 * to a room, or to one account (`account:<id>`). Only from the module's own context, with the `realtime` capability; the message
 * is JSON of at most 64 KB. Nothing says who is listening: topics are the module's, and each connection was let in by
 * the module's own `topics`. Redis being away fails with UNAVAILABLE, since a message lost is not asked for again.
 * In the change's transaction (`inTransaction`) it goes once that commits, as a realtime update does (decision 0014 point 15): a
 * message carries its data, so visitors never see a change that rolls back. Without Redis it fails before the change;
 * a publish that fails after the commit is in the error log, and the change stays.
 */
export async function sendRealtimeMessage(ctx: ServiceContext, topic: string, type: string, data?: unknown): Promise<void> {
  const plugin = installedModuleOf(ctx, () => forbidden({ key: 'realtime.errors.modulesOwn' }, 'Realtime updates are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  if (!REALTIME_TOPIC.test(topic)) throw validation({ key: 'realtime.errors.topic' }, 'A realtime topic is 1 to 200 letters, digits and :._-', [{ path: 'topic', message: 'Not a realtime topic', key: 'realtime.errors.notATopic' }])
  const text = socketEnvelope(type, data)
  await requireCapability(ctx, 'realtime')
  const messages = ctx.messages
  const unavailable = () => serviceUnavailable({ key: 'realtime.errors.socketsUnavailable' }, 'Two-way connections are not available just now')
  if (!messages) throw unavailable()
  // On no transaction the step runs within `afterCommit`, and its failure is the caller's; after a commit, it is logged.
  let atOnce = true
  await afterCommit(ctx, async () => {
    try {
      await messages.publish(socketChannel(plugin, topic), { kind: 'message', data: text })
    } catch (error) {
      if (atOnce) throw unavailable()
      await recordError(ctx, { source: `package:${plugin}`, plugin, scope: 'socket', error }).catch(() => null)
    }
  })
  atOnce = false
}

/**
 * A socket of an installed module that is on, at its declared `path` (`/rooms/:room`), with the message types a visitor
 * may send on it: `validateTree`'s `visitorSockets`, for the website editor's `listenSocket` and `sendSocket`.
 */
export function findVisitorSocket(plugin: string, path: string): { messages: string[] } | undefined {
  const installed = installedModules().find(candidate => candidate.name === plugin)
  const found = installed && isInstalledModuleOn(plugin) ? socketsOf(installed).find(socket => socket.path === path) : undefined
  return found ? { messages: Object.keys(found.messages) } : undefined
}

/** A module's socket for `path` (as visitors write it under the module's name), with its `:params`; null for none. */
export function matchSocket(plugin: ShadeModule, path: string): { socket: ModuleSocket, params: Record<string, string> } | null {
  for (const socket of socketsOf(plugin)) {
    const params = matchPath(socket.path, path)
    if (params) return { socket, params }
  }
  return null
}

const SOCKET_KEYS = ['path', 'auth', 'rateLimit', 'messages', 'maxMessagesPerSecond', 'maxConnectionsPerAddress', 'topics', 'message']

/** What is wrong with the module's manifest part `realtime`: `{ sockets? }`, and each socket. The loader lists every problem at once. */
export function realtimeProblems(plugin: ShadeModule, problems: string[]): void {
  const part = plugin.realtime as unknown
  if (part === undefined) return
  if (!isPlainObject(part)) {
    problems.push('realtime must be { sockets }')
    return
  }
  for (const extra of Object.keys(part).filter(name => name !== 'sockets' && name !== 'events')) problems.push(`realtime: "${extra.slice(0, 40)}" is not sockets or events`)
  socketProblems(plugin, part.sockets, problems)
  eventTopicProblems(part.events, problems)
}

/** What is wrong with `realtime.events` (decision 0014): full event names, each with a function giving its topics. */
function eventTopicProblems(events: unknown, problems: string[]): void {
  if (events === undefined) return
  if (!isPlainObject(events)) {
    problems.push('realtime.events must be { "<source>.<thing>.<verb>": event => topic }')
    return
  }
  for (const [name, topics] of Object.entries(events)) {
    if (!/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){2,}$/.test(name)) problems.push(`realtime.events: "${name.slice(0, 80)}" is not an event's full name`)
    if (typeof topics !== 'function') problems.push(`realtime.events: "${name.slice(0, 80)}" must be a function event => topic`)
  }
}

/** What is wrong with `realtime.sockets` (decision 0014 point 15). */
function socketProblems(plugin: ShadeModule, sockets: unknown, problems: string[]): void {
  if (sockets === undefined) return
  if (!Array.isArray(sockets)) {
    problems.push('realtime.sockets must be a list of { path, auth, messages, topics, message }')
    return
  }
  if (sockets.length > SOCKET_LIMITS.sockets) problems.push(`realtime.sockets: at most ${SOCKET_LIMITS.sockets} sockets`)
  const abilities = new Set(Object.keys(accountRolesOf(plugin)).flatMap(name => accountRoleAbilities(accountRolesOf(plugin), name)))
  const paths = new Set<string>()
  for (const entry of sockets as unknown[]) {
    if (!isPlainObject(entry) || typeof entry.path !== 'string') {
      problems.push('each socket must be { path, auth, messages, topics, message }')
      continue
    }
    // Read as the manifest holds it: every part is checked below.
    const declared: DeclaredSocket = { socket: entry, path: entry.path, key: `socket ${entry.path.slice(0, 80)}` }
    socketPathProblems(declared, paths, problems)
    socketAuthProblems(declared, abilities, problems)
    socketMessageProblems(declared, problems)
    socketHandlerProblems(declared, problems)
  }
}

/** One socket as the manifest holds it: its parts unchecked, its path a string, `key` naming it in problems. */
interface DeclaredSocket {
  socket: Record<string, unknown>
  path: string
  key: string
}

/** A path that starts with `/`, declared once (`paths` holds those seen before), and no keys besides the socket's own. */
function socketPathProblems({ socket, path, key }: DeclaredSocket, paths: Set<string>, problems: string[]): void {
  if (!path.startsWith('/')) problems.push(`${key} must start with /`)
  if (paths.has(path)) problems.push(`${key} is declared twice`)
  paths.add(path)
  for (const extra of Object.keys(socket).filter(name => !SOCKET_KEYS.includes(name))) problems.push(`${key}: "${extra.slice(0, 40)}" is not one of ${SOCKET_KEYS.join(', ')}`)
}

/** `auth`, with an ability one of the module's account roles gives (`abilities`), and the rate limit it needs. */
function socketAuthProblems({ socket, path, key }: DeclaredSocket, abilities: ReadonlySet<string>, problems: string[]): void {
  const auth = socket.auth as unknown
  if (auth !== 'public' && auth !== 'account' && !(isPlainObject(auth) && Object.keys(auth).length === 1 && typeof auth.account === 'string')) {
    problems.push(`${key}: auth must be 'public', 'account' or { account: '<ability>' }`)
  } else if (isPlainObject(auth)) {
    const ref = abilityRef(auth.account)
    if (!ref || ref.plugin) problems.push(`${key}: { account: ${JSON.stringify(String(auth.account)).slice(0, 120)} } is not an ability of the plugin's own: lowercase words joined by dots (chat.read)`)
    else if (!abilities.has(ref.ability)) problems.push(`${key} needs the ability "${ref.ability}", which none of the plugin's account roles gives`)
  }
  if (auth === 'public' && !socket.rateLimit) problems.push(`${key}: a public socket needs a rate limit`)
  if (socket.rateLimit !== undefined) {
    problems.push(...rateLimitProblems(path.slice(0, 80), routeAuthKind({ auth: auth as never }), isPlainObject(socket.rateLimit) ? socket.rateLimit : {}, 'socket'))
  }
}

/** `messages`: at least one type and at most the limit, each a message type with a zod schema. */
function socketMessageProblems({ socket, key }: DeclaredSocket, problems: string[]): void {
  const types = isPlainObject(socket.messages) ? Object.entries(socket.messages) : null
  if (!types?.length) {
    problems.push(`${key}: messages must name each message type with the zod schema of its data`)
    return
  }
  if (types.length > SOCKET_LIMITS.messageTypes) problems.push(`${key}: at most ${SOCKET_LIMITS.messageTypes} message types`)
  for (const [type, schema] of types) {
    const problem = SOCKET_TYPE.test(type) ? null : `"${type.slice(0, 40)}" is not a message type (1 to 40 letters, digits and _.:-, starting with a letter)`
    if (problem) problems.push(`${key}: ${problem}`)
    else if (!(schema instanceof z.ZodType)) problems.push(`${key}: the data of "${type}" must be a zod schema`)
  }
}

/** The socket's own lower limits, and its `topics` and `message` functions. */
function socketHandlerProblems({ socket, key }: DeclaredSocket, problems: string[]): void {
  for (const [name, max] of [['maxMessagesPerSecond', SOCKET_LIMITS.perSecond], ['maxConnectionsPerAddress', SOCKET_LIMITS.perAddress]] as const) {
    const value = socket[name] as unknown
    if (value !== undefined && (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > max)) problems.push(`${key}: ${name} is a whole number from 1 to ${max}`)
  }
  if (typeof socket.topics !== 'function') problems.push(`${key}: topics must be a function (ctx, request) that gives the topics to listen to`)
  if (typeof socket.message !== 'function') problems.push(`${key}: message must be a function (ctx, message, connection)`)
}

/**
 * The lines the module's sockets add to the consent: `realtime` gets each socket (`socket <path> (<auth>)`, apart from
 * the routes' update lines, in the words packages signed before the rename carry), `accounts` each one that needs an account.
 */
export function socketLines(plugin: ShadeModule): { realtime: string[], accounts: string[] } {
  // Each mapped event: its updates go to whoever may read the routes' answers, as a route's own `realtime` does.
  const realtime: string[] = Object.keys(eventTopicsOf(plugin)).map(event => `updates on ${event}`)
  const accounts: string[] = []
  for (const socket of socketsOf(plugin)) {
    if (typeof socket?.path !== 'string') continue
    const kind = routeAuthKind(socket)
    const ability = routeAccountAbility(socket)
    realtime.push(`socket ${socket.path} (${kind}${ability ? `: ${ability}` : ''})`)
    if (kind === 'account') accounts.push(`socket ${socket.path}${ability ? ` (${ability})` : ''}`)
  }
  return { realtime, accounts }
}
