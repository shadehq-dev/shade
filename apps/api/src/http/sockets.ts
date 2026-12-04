import type { IncomingMessage, Server } from 'node:http'
import { Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import type { Hono } from 'hono'
import { bindPrincipal, bindRequestAccount, closeStep, openStep, capabilityActive, forModule, isShadeError, isAccountsOn, log, metrics, moduleActor, resolveAccountSession, socketChannel, socketEnvelope, SOCKET_CLOSE, SOCKET_LIMITS, accountRolesFor, type SocketConnection } from '@shadestack/core/services'
import { installedModules, isModuleOn, isInstalledModuleOn, type ModuleAccount } from '@shadestack/core/installed'
import type { Runtime } from '../bootstrap/runtime.ts'
import { baseContext } from './context.ts'
import { requireAccountAbility } from './controllers/modules.ts'
import { admissionOf, expectUpgrade, type SocketAdmission } from './controllers/sockets.ts'
import type { AppEnv } from './env.ts'

/**
 * Two-way connections with visitors (decision 0014 point 15), the only place that knows the WebSocket library (`ws`, in
 * `noServer` mode: Node has no WebSocket server of its own). The server's `upgrade` event becomes a request of the
 * API's own app, so an upgrade passes the same middleware, CORS-free checks, rate limits and sign-in as a call to an account
 * route (http/controllers/sockets.ts); a refused one gets that answer as ordinary HTTP on the raw socket, and only an
 * admitted one is handed to `ws`.
 *
 * A connection ends (and says why, in the close code, `SOCKET_CLOSE`): after 30 minutes or when this container stops
 * (1001: the page opens a new one through the checks again), when the visitor signs out or loses the ability (4403),
 * when the module, its realtime capability or the realtime feature is switched off (4404), on an invalid message or a flood
 * (1003, 1007, 1008), a handler that failed (1011) or a connection that cannot keep up (1013). Every 15 seconds an open
 * connection asks again whether it may stay open.
 */

/** A connection whose unsent messages are over this many bytes cannot keep up. */
const MAX_BUFFERED_BYTES = 1_048_576
/** Messages waiting for the module's handler, which runs them one after the other. */
const MAX_PENDING = 50
const PING_MS = 25_000
const HANDSHAKE_MS = 10_000

const openConnections = metrics.gauge({ name: 'shade_socket_connections_open', help: 'Two-way connections with visitors open in this container.' })
const REASONS = ['ended', 'lifetime', 'not_text', 'invalid', 'violation', 'failed', 'too_slow', 'not_allowed', 'off', 'client']
const closes = metrics.counter({ name: 'shade_socket_closes_total', help: 'Two-way connections that ended, by why.', labels: { reason: REASONS } })
const messages = metrics.counter({ name: 'shade_socket_messages_total', help: 'Messages over two-way connections, from visitors (in) and to them (out).', labels: { direction: ['in', 'out'] } })

const reasonOf = (code: number): string => {
  switch (code) {
    case SOCKET_CLOSE.normal: return 'ended'
    case SOCKET_CLOSE.goingAway: return 'lifetime'
    case SOCKET_CLOSE.notText: return 'not_text'
    case SOCKET_CLOSE.invalid: return 'invalid'
    case SOCKET_CLOSE.violation: return 'violation'
    case SOCKET_CLOSE.failed: return 'failed'
    case SOCKET_CLOSE.tooSlow: return 'too_slow'
    case SOCKET_CLOSE.notAllowed: return 'not_allowed'
    case SOCKET_CLOSE.off: return 'off'
    default: return 'client'
  }
}

/** Ends of the connections open now. */
const endings = new Set<(code: number) => void>()

/** Closes every open connection with 1001 so pages open new ones on another container (a stopping container, decision 0004 point 13.3). */
export function endSockets(): void {
  for (const end of [...endings]) end(SOCKET_CLOSE.goingAway)
}

/** Answers on the raw socket as HTTP and closes it. */
async function refuse(socket: Duplex, response: Response): Promise<void> {
  const body = Buffer.from(await response.arrayBuffer())
  const lines = [`HTTP/1.1 ${response.status} ${response.statusText || 'Refused'}`]
  response.headers.forEach((value, name) => {
    if (!['content-length', 'connection', 'transfer-encoding'].includes(name)) lines.push(`${name}: ${value}`)
  })
  lines.push('Connection: close', `Content-Length: ${body.length}`, '', '')
  socket.end(Buffer.concat([Buffer.from(lines.join('\r\n')), body]))
}

const refusal = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

/** The upgrade as a Fetch request, or null when it cannot be one. */
function asRequest(req: IncomingMessage): Request | null {
  const key = req.headers['sec-websocket-key']
  if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13' || typeof key !== 'string' || !/^[+/0-9A-Za-z]{22}==$/.test(key) || !req.headers.host) return null
  try {
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    return new Request(new URL(req.url ?? '/', `http://${req.headers.host}`), { method: 'GET', headers })
  } catch {
    return null
  }
}

/** How long a connection lives and how often it checks it may stay open: the limits' own, shorter in tests. */
export interface SocketTiming {
  lifetimeMs: number
  recheckMs: number
}

/**
 * Lets `server` accept WebSocket upgrades for the app's module sockets (the public and `all` container roles). Every
 * upgrade runs through the app first.
 */
export function attachSockets(server: Server, app: Hono<AppEnv>, runtime: Runtime, timing: SocketTiming = SOCKET_LIMITS): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: SOCKET_LIMITS.messageBytes, perMessageDeflate: false, clientTracking: false })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    if (socket instanceof Socket) socket.setTimeout(HANDSHAKE_MS, () => socket.destroy())
    upgrade(req, socket, head).catch((error: unknown) => {
      void runtime.reportError({ source: 'api', scope: 'socket', error })
      void refuse(socket, refusal(500, 'INTERNAL', 'Something went wrong')).catch(() => socket.destroy())
    })
  })

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const request = asRequest(req)
    if (!request) return refuse(socket, refusal(400, 'VALIDATION', 'Not a WebSocket upgrade'))
    expectUpgrade(request)
    const response = await app.fetch(request, { incoming: req })
    const admission = admissionOf(request)
    if (!admission) return refuse(socket, response.status === 204 ? refusal(404, 'NOT_FOUND', 'Not found') : response)
    // Subscribed before the connection is accepted: a Redis that is away is a 503 the page can read, not a silent socket.
    const unsubscribers: (() => Promise<void>)[] = []
    let deliver: (text: string) => void = () => {}
    let done = false
    const cleanup = () => {
      if (done) return
      done = true
      admission.release()
      for (const unsubscribe of unsubscribers) void unsubscribe().catch(() => {})
    }
    socket.once('close', cleanup)
    try {
      for (const topic of admission.topics) {
        unsubscribers.push(await runtime.redis.ports.messages.subscribe(socketChannel(admission.plugin, topic), (message) => {
          if (message.data !== undefined) deliver(message.data)
        }))
      }
    } catch {
      cleanup()
      return refuse(socket, refusal(503, 'UNAVAILABLE', 'Two-way connections are not available just now'))
    }
    if (!socket.readable || !socket.writable) return cleanup()
    wss.handleUpgrade(req, socket, head, (ws) => {
      deliver = open(ws, socket, admission, cleanup)
    })
  }

  /** Runs an accepted connection; returns how a message for it is delivered. */
  function open(ws: WebSocket, socket: Duplex, admission: SocketAdmission, cleanup: () => void): (text: string) => void {
    const { plugin, socket: definition, params } = admission
    let account: ModuleAccount | undefined = admission.account
    let closedWith: number | null = null
    let alive = true
    let pending = 0
    let queue: Promise<void> = Promise.resolve()
    let windowStart = Date.now()
    let inWindow = 0
    const perSecond = definition.maxMessagesPerSecond ?? SOCKET_LIMITS.perSecond

    const end = (code: number): void => {
      if (closedWith !== null) return
      closedWith = code
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code)
      // A page that does not answer the close is cut off; the container's shutdown waits for no one.
      setTimeout(() => ws.terminate(), 2000).unref()
    }
    const send = (text: string): void => {
      if (ws.readyState !== ws.OPEN) return
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return end(SOCKET_CLOSE.tooSlow)
      messages.inc({ direction: 'out' })
      ws.send(text)
    }
    const connection: SocketConnection = {
      send: (type, data) => send(socketEnvelope(type, data)),
      close: () => end(SOCKET_CLOSE.normal)
    }

    openConnections.inc()
    endings.add(end)
    const lifetime = setTimeout(() => end(SOCKET_CLOSE.goingAway), timing.lifetimeMs)
    const pings = setInterval(() => {
      if (!alive) return void ws.terminate()
      alive = false
      ws.ping()
    }, PING_MS)
    const rechecks = setInterval(() => void recheck().catch((error: unknown) => log.warn('a socket could not be checked again', { plugin, error })), timing.recheckMs)
    ws.on('pong', () => {
      alive = true
    })
    // A frame over 64 KB or not valid UTF-8 makes `ws` fail and close the connection itself; the error needs a listener.
    ws.on('error', () => void setTimeout(() => ws.terminate(), 2000).unref())
    ws.once('close', () => {
      clearTimeout(lifetime)
      clearInterval(pings)
      clearInterval(rechecks)
      endings.delete(end)
      openConnections.dec()
      closes.inc({ reason: reasonOf(closedWith ?? 0) })
      cleanup()
    })

    /** Whether the visitor, the ability and the switches still allow it (decision 0014 point 15.5). */
    async function recheck(): Promise<void> {
      if (closedWith !== null) return
      const declared = installedModules().find(candidate => candidate.name === plugin)?.capabilities
      if (!isInstalledModuleOn(plugin) || !isModuleOn('realtime')) return end(SOCKET_CLOSE.off)
      if (declared?.realtime?.need === 'optional' && !await capabilityActive(runtime, plugin, 'realtime')) return end(SOCKET_CLOSE.off)
      if (!account) return
      if (declared?.accounts?.need === 'optional' && !await capabilityActive(runtime, plugin, 'accounts')) return end(SOCKET_CLOSE.off)
      if (!await isAccountsOn(runtime)) return end(SOCKET_CLOSE.notAllowed)
      const session = await resolveAccountSession(await runtime.accountAuth, admission.headers)
      if (session.account?.id !== account.id) return end(SOCKET_CLOSE.notAllowed)
      account = { ...account, roles: await accountRolesFor(runtime, account.id, plugin) }
      try {
        requireAccountAbility(account, definition)
      } catch {
        end(SOCKET_CLOSE.notAllowed)
      }
    }

    async function handle(text: string): Promise<void> {
      let message: unknown
      try {
        message = JSON.parse(text)
      } catch {
        return end(SOCKET_CLOSE.invalid)
      }
      const envelope = message as { type?: unknown, data?: unknown } | null
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || Object.keys(envelope).some(key => key !== 'type' && key !== 'data') || typeof envelope.type !== 'string') return end(SOCKET_CLOSE.invalid)
      const schema = Object.hasOwn(definition.messages, envelope.type) ? definition.messages[envelope.type] : undefined
      if (!schema) return end(SOCKET_CLOSE.violation)
      const parsed = schema.safeParse(envelope.data)
      if (!parsed.success) return end(SOCKET_CLOSE.invalid)
      // As for a route call: the module's own actor on this request's context, with the visitor as `message.account`.
      // A step of its own per message, closed once it is handled (decision 0019 point 8.3).
      const ctx = bindPrincipal(openStep(baseContext(runtime, 'api')), moduleActor(plugin))
      if (account) bindRequestAccount(ctx, account.id, plugin)
      try {
        await definition.message(forModule(ctx, plugin), { type: envelope.type, data: parsed.data, params, ...(account ? { account } : {}) }, connection)
      } catch (error) {
        if (isShadeError(error)) return connection.send('error', { code: error.code, message: error.message })
        void runtime.reportError({ source: 'api', plugin, scope: 'socket', error })
        end(SOCKET_CLOSE.failed)
      } finally {
        closeStep(ctx)
      }
    }

    ws.on('message', (raw: RawData, isBinary: boolean) => {
      if (closedWith !== null) return
      if (isBinary) return end(SOCKET_CLOSE.notText)
      const now = Date.now()
      if (now - windowStart >= 1000) {
        windowStart = now
        inWindow = 0
      }
      if (++inWindow > perSecond) return end(SOCKET_CLOSE.violation)
      if (pending >= MAX_PENDING) return end(SOCKET_CLOSE.tooSlow)
      messages.inc({ direction: 'in' })
      pending++
      const text = Array.isArray(raw) ? Buffer.concat(raw).toString('utf8') : Buffer.from(raw as ArrayBuffer).toString('utf8')
      queue = queue.then(() => handle(text)).catch((error: unknown) => {
        void runtime.reportError({ source: 'api', plugin, scope: 'socket', error })
        end(SOCKET_CLOSE.failed)
      }).finally(() => { pending-- })
    })
    // The raw socket closing without a close frame (a dropped network) ends it too.
    socket.once('close', () => ws.terminate())
    return send
  }
}
