import { backoffDelay, PROCESS_BACKOFF, type Backoff } from './backoff.ts'
import {
  checkedAddresses,
  nodeSend,
  OutboundFailure,
  OutboundRefusal,
  seamSend,
  targetOf,
  OUTBOUND_TIMEOUT_MS,
  type OutboundRequest,
  type OutboundSeams,
  type OutboundVerdict,
  type RawAnswer
} from './outbound.ts'
import type { Connection, ConnectionCloseReason, ConnectionKind, ConnectionOptions, Connections, ConnectionState, ConnectionStatus } from './ports.ts'
import { scrub } from './scrub.ts'

/*
 * Long-lived connections out of a trusted module's process (decision 0014 point 13): WebSockets (`wss://`) and streams (`https://`
 * answers read as they come). They leave SHADE through the same gate as `moduleFetch` (`kernel/outbound.ts`): the caller's
 * `authorize` says whether an address may be called, every address the host resolves to must be public, and the
 * connection goes to the address that was checked, never to a second lookup's. The rules are applied again at every
 * reconnect, so an admin's change counts at the next attempt. There are no redirects: a WebSocket upgrade or a stream that
 * is answered with one is refused, so a header with a credential never travels past its own origin.
 *
 * Limits, set here and not by the module: a message or chunk of at most 1 MB; messages handed over one at a time, in
 * order, and a process that falls a megabyte behind for 10 seconds has the connection closed (`too-slow`); 2 minutes
 * without data, a ping answer included, closes it (`idle`; the client pings every 30 seconds, so a quiet but healthy
 * WebSocket stays open); at most 8 open per module (`ConnectionLimiter`). A dropped connection is opened again with the
 * process crash's backoff (1 second doubling to 5 minutes, jitter), and its attempts count from zero once it held for a
 * minute. Closing (the module's `close()`, or `closeAll` when the process stops) sends a close frame and, a second later,
 * destroys the socket.
 *
 * Node's own `WebSocket` is not used: it connects by host name, which would leave a second lookup between the checks and
 * the connection. No file here is reachable from the admin's browser bundle (`context.ts` imports only types).
 */

const CONNECTION_MAX_MESSAGE_BYTES = 1024 * 1024
const CONNECTION_IDLE_MS = 120_000
const CONNECTION_PING_MS = 30_000
const CONNECTION_BACKLOG_BYTES = 1024 * 1024
const CONNECTION_BACKLOG_GRACE_MS = 10_000
const CONNECTION_STABLE_MS = 60_000
const CONNECTION_CLOSE_GRACE_MS = 1_000
export const CONNECTION_MAX_PER_PLUGIN = 8
/** More than this waiting to be written to a WebSocket and `send` says no. */
const MAX_SEND_BACKLOG_BYTES = 4 * 1024 * 1024
const LAST_ERROR_MAX = 200

/** The times, for tests to shorten. */
export interface ConnectionTimings {
  idleMs: number
  pingMs: number
  backlogGraceMs: number
  stableMs: number
  closeGraceMs: number
  connectMs: number
  backoff: Backoff
}

const DEFAULT_TIMINGS: ConnectionTimings = {
  idleMs: CONNECTION_IDLE_MS,
  pingMs: CONNECTION_PING_MS,
  backlogGraceMs: CONNECTION_BACKLOG_GRACE_MS,
  stableMs: CONNECTION_STABLE_MS,
  closeGraceMs: CONNECTION_CLOSE_GRACE_MS,
  connectMs: OUTBOUND_TIMEOUT_MS,
  backoff: PROCESS_BACKOFF
}

/** The module already holds as many connections as it may. */
export class ConnectionLimitError extends Error {
  override name = 'ConnectionLimitError'
  readonly limit: number
  constructor(limit: number) {
    super(`At most ${limit} connections may be open at once`)
    this.limit = limit
  }
}

/** Counts a module's open connections: `acquire` gives the release, or null at the limit. */
export interface ConnectionLimiter {
  acquire(): (() => void) | null
}

/** A count in this thread's memory (tests, scripts). */
export function localConnectionLimiter(max = CONNECTION_MAX_PER_PLUGIN): ConnectionLimiter {
  let open = 0
  return {
    acquire() {
      if (open >= max) return null
      open++
      let released = false
      return () => {
        if (released) return
        released = true
        open--
      }
    }
  }
}

/**
 * A count shared between the threads of one module's processes, on a `SharedArrayBuffer`: the module's total in the
 * last element of `view`, raised only while below the limit (compare and swap, so two threads opening the last
 * connection together get it once, never both nor neither), and each thread's own share in its slot, so a thread that
 * ends gives its connections back at once (`freeConnectionSlot`).
 */
export function sharedConnectionLimiter(view: Int32Array, slot: number, max = CONNECTION_MAX_PER_PLUGIN): ConnectionLimiter {
  const total = view.length - 1
  return {
    acquire() {
      for (;;) {
        const now = Atomics.load(view, total)
        if (now >= max) return null
        if (Atomics.compareExchange(view, total, now, now + 1) === now) break
      }
      Atomics.add(view, slot, 1)
      let released = false
      return () => {
        if (released) return
        released = true
        Atomics.sub(view, slot, 1)
        Atomics.sub(view, total, 1)
      }
    }
  }
}

/** A thread's slot of a shared count, freed when the thread ended: its connections died with it. */
export function freeConnectionSlot(view: Int32Array, slot: number): void {
  Atomics.sub(view, view.length - 1, Atomics.exchange(view, slot, 0))
}

export interface ConnectionManagerOptions extends OutboundSeams {
  /** Whether an address may be connected to: asked at `open` and at every reconnect (the `streams` of the `network` capability). */
  authorize: (url: URL) => Promise<OutboundVerdict>
  limiter?: ConnectionLimiter
  /** Every change of what the connections' states are, all of them, for the Modules page. */
  onChange?: (statuses: ConnectionStatus[]) => void
  /**
   * Counts one attempt to connect, the first and every reconnect (`outbound-limit.ts`, decision 0011 point 13): throws
   * `OutboundFailure` with reason `throttled` when the module is over its limit for the host. Asked after the rules allowed it.
   */
  onAttempt?: (url: URL) => Promise<void>
  /** A handler of the module threw: the module's own log. The connection goes on. */
  onHandlerError?: (error: unknown) => void
  /** Opens WebSockets (the API's client); without it only streams open. */
  webSocket?: WebSocketConnector
  timings?: Partial<ConnectionTimings>
  random?: () => number
}

/** The address asked for, or a refusal: not an address, not `wss` or `https`, or with a user name or password in it. */
export function parseConnectionTarget(input: string | URL): URL {
  let url: URL
  try {
    url = new URL(String(input))
  } catch {
    throw new OutboundRefusal('address', 'that address')
  }
  if (url.username || url.password) throw new OutboundRefusal('address', targetOf(url))
  if (url.protocol !== 'wss:' && url.protocol !== 'https:') throw new OutboundRefusal('scheme', url.protocol)
  url.hash = ''
  return url
}

/** Headers the connection sets itself, and the WebSocket handshake's: never the module's. */
const OWN_HEADERS = /^(host|connection|upgrade|content-length|transfer-encoding|keep-alive|te|trailer|expect|proxy-.*|sec-websocket-.*)$/i

function plainHeaders(given: Record<string, string> | undefined): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(given ?? {})) {
    if (!OWN_HEADERS.test(name)) headers[name.toLowerCase()] = String(value)
  }
  return headers
}

/** How an attempt that was allowed but did not connect reads, with the address's scheme and host only. */
function failureText(error: unknown, url: URL): string {
  if (error instanceof OutboundFailure) return error.message
  const code = (error as { code?: unknown } | null)?.code
  return `${targetOf(url)} could not be reached${typeof code === 'string' ? ` (${code})` : ''}`
}

/** What a transport ended with. */
interface End {
  reason: ConnectionCloseReason
  code?: number
}

/** One open connection's transport: a WebSocket or a stream. */
interface Transport {
  readonly ended: Promise<End>
  send(data: string | Uint8Array): boolean
  /** Ends it as the module's (or shutdown's) own close: a close frame (with `code`, 1000 by default), then the socket once the grace is over. */
  close(code?: number): void
}

/** Hands messages over one at a time and holds the socket back while the process is behind. */
class Pump {
  readonly #deliver: (message: string | Uint8Array) => void | Promise<void>
  readonly #hooks: { pause: () => void, resume: () => void, overrun: () => void }
  readonly #graceMs: number
  readonly #queue: { message: string | Uint8Array, size: number }[] = []
  #bytes = 0
  #running = false
  #paused = false
  #timer: ReturnType<typeof setTimeout> | undefined
  #waiting: (() => void)[] = []

  constructor(deliver: (message: string | Uint8Array) => void | Promise<void>, hooks: { pause: () => void, resume: () => void, overrun: () => void }, graceMs: number) {
    this.#deliver = deliver
    this.#hooks = hooks
    this.#graceMs = graceMs
  }

  push(message: string | Uint8Array, size: number): void {
    this.#queue.push({ message, size })
    this.#bytes += size
    if (!this.#paused && this.#bytes >= CONNECTION_BACKLOG_BYTES) {
      this.#paused = true
      this.#hooks.pause()
      this.#timer = setTimeout(() => this.#hooks.overrun(), this.#graceMs)
    }
    void this.#drain()
  }

  /** Whether the socket is being held back: the process is a megabyte behind. */
  get paused(): boolean {
    return this.#paused
  }

  /** Resolves at once, or once the process caught up when it is behind (a stream waits here before reading on). */
  whenCaughtUp(): Promise<void> {
    return this.#paused ? new Promise<void>(resolve => this.#waiting.push(resolve)) : Promise.resolve()
  }

  /** Resolves once everything queued was handed over, or after `ms`. */
  async drained(ms: number): Promise<void> {
    const deadline = Date.now() + ms
    while ((this.#queue.length || this.#running) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
  }

  /** Drops what is still queued. */
  clear(): void {
    this.#queue.length = 0
    this.#bytes = 0
    this.#release()
  }

  async #drain(): Promise<void> {
    if (this.#running) return
    this.#running = true
    try {
      while (this.#queue.length) {
        const item = this.#queue.shift()!
        this.#bytes -= item.size
        if (this.#paused && this.#bytes < CONNECTION_BACKLOG_BYTES / 2) this.#release()
        await this.#deliver(item.message)
      }
    } finally {
      this.#running = false
    }
  }

  #release(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = undefined
    if (this.#paused) {
      this.#paused = false
      this.#hooks.resume()
    }
    for (const resolve of this.#waiting.splice(0)) resolve()
  }
}

/** What a transport needs of the connection that runs it. */
interface TransportContext {
  timings: ConnectionTimings
  pump: Pump
  /** The pump's hold on the socket, set once a WebSocket is open. */
  hold: { pause?: () => void, resume?: () => void }
}

/** What the WebSocket client (the API's, `apps/api/src/threads/websocket-client.ts`) is asked to connect to. */
export interface WebSocketRequest {
  url: URL
  /** The checked address: the connection goes here and nowhere else, with TLS checked against the URL's host name. */
  address: string
  /** Without `Host`, `Upgrade`, `Connection` and `Sec-WebSocket-*`. */
  headers: Record<string, string>
  protocols: readonly string[]
  /** The longest message it may read: a frame announcing more is refused before it is read. */
  maxPayload: number
  connectMs: number
  /** Aborts the attempt (not the connection once it is open). */
  signal: AbortSignal
  seams: OutboundSeams
}

/** What an open WebSocket tells the connection. */
export interface WebSocketHandlers {
  /** A message: text as a string, binary as bytes. */
  message: (message: string | Uint8Array) => void
  /** Any frame arrived, a ping or a pong too. */
  activity: () => void
  /** It ended; `violation` when the server broke the protocol (`too-large`: over `maxPayload`). */
  closed: (info: { code?: number, violation?: 'too-large' | 'protocol' }) => void
}

/** An open WebSocket. */
export interface WebSocketPeer {
  send: (data: string | Uint8Array) => void
  ping: () => void
  /** Starts the close handshake with this code. */
  close: (code: number) => void
  /** Destroys the socket at once. */
  terminate: () => void
  /** Holds the socket back (and lets go) while the process is behind. */
  pause: () => void
  resume: () => void
  /** Bytes written that the socket has not taken yet. */
  readonly queued: number
}

/**
 * Opens a WebSocket, resolving once it is open and rejecting with `OutboundRefusal` (`redirects`) or `OutboundFailure`.
 * Provided by the API (`apps/api`, the only place that knows the WebSocket library, as for visitors' sockets); the kernel
 * has none of its own, so no library is reachable from the admin's bundle.
 */
export type WebSocketConnector = (request: WebSocketRequest, handlers: WebSocketHandlers) => Promise<WebSocketPeer>

/** A WebSocket as a transport: pings, the idle timeout and the close handshake around the client's own frames. */
async function webSocketTransport(connect: WebSocketConnector, request: Omit<WebSocketRequest, 'maxPayload'>, context: TransportContext): Promise<Transport> {
  const { timings, pump } = context
  let end: End | null = null
  let resolveEnded: (end: End) => void = () => {}
  const ended = new Promise<End>((resolve) => {
    resolveEnded = resolve
  })
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  const held: { peer?: WebSocketPeer, pinger?: ReturnType<typeof setInterval> } = {}
  let closing = false

  const touch = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      end ??= { reason: 'idle' }
      held.peer?.terminate()
    }, timings.idleMs)
  }
  /** Ends it for `why` (the first reason stands): a close frame, then the socket once the grace is over. */
  const closeWith = (why: End, code: number) => {
    end ??= why
    if (closing) return
    closing = true
    held.peer?.close(code)
    closeTimer = setTimeout(() => held.peer?.terminate(), timings.closeGraceMs)
  }

  held.peer = await connect({ ...request, maxPayload: CONNECTION_MAX_MESSAGE_BYTES }, {
    message: (message) => {
      if (end) return
      pump.push(message, typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength)
    },
    activity: touch,
    closed: (info) => {
      clearTimeout(idleTimer)
      clearTimeout(closeTimer)
      clearInterval(held.pinger)
      if (info.violation) end ??= { reason: info.violation === 'too-large' ? 'too-large' : 'protocol', ...(info.code === undefined ? {} : { code: info.code }) }
      resolveEnded(end ?? (info.code === undefined ? { reason: 'server' } : { reason: 'server', code: info.code }))
    }
  })
  held.pinger = setInterval(() => {
    if (!end) held.peer?.ping()
  }, timings.pingMs)
  touch()
  // The pump's hold on the socket and the overrun are the connection's (`#connect`): they reach it through the peer.
  // Filled into the object the pump's hooks call (`#connect`), never replaced: a new object would leave them calling
  // nothing, and the socket would never be held back.
  context.hold.pause = () => held.peer?.pause()
  context.hold.resume = () => held.peer?.resume()
  if (pump.paused) held.peer?.pause()

  return {
    ended,
    send(data) {
      const peer = held.peer
      if (end || !peer) return false
      const size = typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength
      if (size > CONNECTION_MAX_MESSAGE_BYTES) throw new RangeError(`A message may be at most ${CONNECTION_MAX_MESSAGE_BYTES} bytes`)
      if (peer.queued > MAX_SEND_BACKLOG_BYTES) return false
      peer.send(data)
      return true
    },
    close(code = 1000) {
      closeWith({ reason: 'closed', code }, code)
    }
  }
}

/** A stream's answer as a transport: its chunks, read only as fast as the process takes them. */
function streamTransport(raw: RawAnswer, context: TransportContext, stopped: { value: boolean }): Transport {
  const { timings, pump } = context
  let end: End | null = null
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const finish = (why: End) => {
    end ??= why
    raw.discard()
    // Lets the read loop go on to see the end, if it waits for the process to catch up.
    pump.clear()
  }
  const touch = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => finish({ reason: 'idle' }), timings.idleMs)
  }
  touch()
  const ended = (async (): Promise<End> => {
    try {
      for await (const chunk of raw.body ?? []) {
        if (end) break
        touch()
        if (chunk.byteLength > CONNECTION_MAX_MESSAGE_BYTES) {
          finish({ reason: 'too-large' })
          break
        }
        pump.push(new Uint8Array(chunk), chunk.byteLength)
        await pump.whenCaughtUp()
      }
    } catch {
      // A reset or a destroyed answer ends the stream like a close does.
    }
    clearTimeout(idleTimer)
    return end ?? { reason: stopped.value ? 'closed' : 'server' }
  })()
  return {
    ended,
    send() {
      throw new TypeError('A stream has no send: it only reads')
    },
    close() {
      finish({ reason: 'closed' })
    }
  }
}

/** One connection a module opened: its attempts, backoff and state. */
class LiveConnection implements Connection {
  readonly kind: ConnectionKind
  readonly #url: URL
  readonly #options: ConnectionOptions
  readonly #manager: ConnectionManager
  readonly #stop = new AbortController()
  readonly done: Promise<void>
  #state: ConnectionState = 'connecting'
  #reconnects = 0
  #lastError: string | null = null
  #transport: Transport | undefined
  #stopped = { value: false }
  #release: (() => void) | null

  constructor(manager: ConnectionManager, url: URL, options: ConnectionOptions, release: () => void, addresses: string[] | undefined) {
    this.#manager = manager
    this.#url = url
    this.#options = options
    this.#release = release
    this.kind = url.protocol === 'wss:' ? 'websocket' : 'stream'
    this.done = this.#run(addresses)
  }

  get state(): ConnectionState {
    return this.#state
  }

  status(): ConnectionStatus {
    return { kind: this.kind, target: targetOf(this.#url), state: this.#state, reconnects: this.#reconnects, lastError: this.#lastError }
  }

  send(data: string | Uint8Array): boolean {
    if (this.kind === 'stream') throw new TypeError('A stream has no send: it only reads')
    return this.#state === 'open' && this.#transport ? this.#transport.send(data) : false
  }

  async close(code?: number): Promise<void> {
    if (code !== undefined && code !== 1000 && !(Number.isInteger(code) && code >= 3000 && code <= 4999)) throw new RangeError('A close code is 1000 or from 3000 to 4999')
    this.#stopped.value = true
    this.#stop.abort()
    this.#transport?.close(code)
    await this.done
  }

  #set(state: ConnectionState, lastError: string | null = this.#lastError): void {
    this.#state = state
    this.#lastError = lastError === null ? null : scrub(lastError, LAST_ERROR_MAX)
    this.#manager.changed()
  }

  async #call(work: (() => void | Promise<void>) | undefined): Promise<void> {
    if (!work) return
    try {
      await work()
    } catch (error) {
      this.#manager.handlerFailed(error)
    }
  }

  async #run(first: string[] | undefined): Promise<void> {
    const { timings, random } = this.#manager
    let preverified = first
    try {
      while (!this.#stopped.value) {
        this.#set(this.#reconnects === 0 ? 'connecting' : 'reconnecting')
        let openedAt = 0
        try {
          const addresses = preverified ?? await this.#manager.verify(this.#url, this.#stop.signal)
          preverified = undefined
          const transport = await this.#connect(addresses)
          this.#transport = transport
          openedAt = Date.now()
          this.#set('open', null)
          void this.#call(() => this.#options.open?.({ reconnects: this.#reconnects }))
          const end = await transport.ended
          this.#transport = undefined
          if (end.reason === 'server' && !this.#stopped.value) await this.#pump?.drained(timings.backlogGraceMs)
          this.#pump?.clear()
          const willReconnect = !this.#stopped.value && this.#options.reconnect !== false
          this.#set(willReconnect ? 'reconnecting' : 'closed')
          void this.#call(() => this.#options.closed?.({ reason: willReconnect ? end.reason : 'closed', ...(end.code === undefined ? {} : { code: end.code }), willReconnect }))
          if (!willReconnect) return
        } catch (error) {
          this.#pump?.clear()
          if (this.#stopped.value) return
          if (error instanceof OutboundRefusal) {
            // The rules no longer allow it (the capability or a host was withdrawn): it does not come back.
            const text = `Refused ${error.target} (${error.reason})`
            this.#set('failed', text)
            await this.#call(() => this.#options.failed?.({ error: text, willReconnect: false }))
            return
          }
          const text = failureText(error, this.#url)
          if (this.#options.reconnect === false) {
            // A connection that asked not to come back (a standard socket's): the attempt that failed is the end.
            this.#set('failed', text)
            await this.#call(() => this.#options.failed?.({ error: text, willReconnect: false }))
            return
          }
          this.#set('reconnecting', text)
          await this.#call(() => this.#options.failed?.({ error: text, willReconnect: true }))
        }
        if (openedAt && Date.now() - openedAt >= timings.stableMs) this.#reconnects = 0
        this.#reconnects++
        this.#set('reconnecting')
        await this.#sleep(backoffDelay(this.#reconnects, random, timings.backoff))
      }
    } finally {
      this.#transport = undefined
      if (this.#state !== 'failed') this.#set('closed')
      this.#release?.()
      this.#release = null
      this.#manager.finished(this)
    }
  }

  #pump: Pump | undefined

  /** One attempt: the handshake or the request, to the checked address; resolves once it is open. */
  async #connect(addresses: string[]): Promise<Transport> {
    const [address = '', ...fallbacks] = addresses
    const { timings } = this.#manager
    const headers = plainHeaders(this.#options.headers)
    const hold: TransportContext['hold'] = {}
    const pump = new Pump(
      message => this.#call(() => this.#options.message(message)),
      {
        pause: () => hold.pause?.(),
        resume: () => hold.resume?.(),
        overrun: () => {
          this.#transport?.close()
          this.#overrun = true
        }
      },
      timings.backlogGraceMs
    )
    this.#pump = pump
    this.#overrun = false
    const context: TransportContext = { timings, pump, hold }
    if (this.kind === 'websocket') {
      const connect = this.#manager.webSocket
      if (!connect) throw new OutboundFailure('connection', targetOf(this.#url), 'This SHADE has no WebSocket client here: WebSockets open in a plugin\'s process only')
      return this.#wrapOverrun(await webSocketTransport(connect, { url: this.#url, address, headers, protocols: this.#options.protocols ?? [], connectMs: timings.connectMs, signal: this.#stop.signal, seams: this.#manager.seams }, context))
    }
    // The attempt's own controller (its connect timeout) joined with the connection's stop, so no listener is added to
    // the long-lived stop signal by hand for every attempt (retries never stop by count, decision 0014 point 13).
    const attempt = new AbortController()
    const signal = AbortSignal.any([this.#stop.signal, attempt.signal])
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      attempt.abort()
    }, timings.connectMs)
    try {
      const request: OutboundRequest = {
        method: 'GET',
        headers: new Headers({ 'accept': 'text/event-stream, */*;q=0.8', ...headers, 'accept-encoding': 'identity' }),
        body: null,
        address,
        fallbacks,
        signal
      }
      const raw = await (this.#manager.seams.send ? seamSend(this.#manager.seams.send, this.#url, request) : nodeSend(this.#url, request, this.#manager.seams))
      if (raw.status >= 300 && raw.status < 400) {
        raw.discard()
        throw new OutboundRefusal('redirects', targetOf(this.#url))
      }
      if (raw.status !== 200) {
        raw.discard()
        throw new OutboundFailure('connection', targetOf(this.#url), `${targetOf(this.#url)} answered ${raw.status}`)
      }
      return this.#wrapOverrun(streamTransport(raw, context, this.#stopped))
    } catch (error) {
      if (error instanceof OutboundRefusal || error instanceof OutboundFailure) throw error
      throw timedOut ? new OutboundFailure('timeout', targetOf(this.#url)) : error
    } finally {
      clearTimeout(timer)
    }
  }

  #overrun = false

  /** A transport closed because the process fell behind says so (`too-slow`), whatever it saw end. */
  #wrapOverrun(transport: Transport): Transport {
    return {
      ...transport,
      send: data => transport.send(data),
      close: code => transport.close(code),
      ended: transport.ended.then(end => (this.#overrun ? { reason: 'too-slow' as const } : end))
    }
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const signal = this.#stop.signal
      if (signal.aborted) return resolve()
      const timer = setTimeout(done, ms)
      function done() {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      signal.addEventListener('abort', done, { once: true })
    })
  }
}

/**
 * The connections of one module's process(es) in this thread (`ctx.connections`): opens them under the rules above and
 * closes them all when the process stops.
 */
export class ConnectionManager implements Connections {
  readonly seams: OutboundSeams
  readonly timings: ConnectionTimings
  readonly random: () => number
  readonly webSocket: WebSocketConnector | undefined
  readonly #options: ConnectionManagerOptions
  readonly #limiter: ConnectionLimiter
  readonly #live = new Set<LiveConnection>()
  #stopped = false
  #sent = ''

  constructor(options: ConnectionManagerOptions) {
    this.#options = options
    this.#limiter = options.limiter ?? localConnectionLimiter()
    this.timings = { ...DEFAULT_TIMINGS, ...options.timings }
    this.random = options.random ?? Math.random
    this.webSocket = options.webSocket
    this.seams = { ...(options.resolve ? { resolve: options.resolve } : {}), ...(options.dial ? { dial: options.dial } : {}), ...(options.ca ? { ca: options.ca } : {}), ...(options.send ? { send: options.send } : {}) }
  }

  /** The rules, for one attempt: the policy's verdict, then the address every name must resolve to (public) and gets pinned to. */
  async verify(url: URL, signal: AbortSignal): Promise<string[]> {
    const verdict = await this.#options.authorize(url)
    if (!verdict.allow) throw new OutboundRefusal(verdict.reason, targetOf(url))
    await this.#options.onAttempt?.(url)
    return checkedAddresses(url, false, this.seams, signal)
  }

  async open(input: string | URL, options: ConnectionOptions): Promise<Connection> {
    if (this.#stopped) throw new Error('The process is stopping: no connection may be opened')
    const url = parseConnectionTarget(input)
    const release = this.#limiter.acquire()
    if (!release) throw new ConnectionLimitError(CONNECTION_MAX_PER_PLUGIN)
    let address: string[] | undefined
    try {
      // Refused here, before anything connects. A host that is not found now is an attempt that failed: it is tried again.
      address = await this.verify(url, AbortSignal.timeout(this.timings.connectMs)).catch((error: unknown) => {
        // A call over the module's limit is refused at once; any other failure is an attempt that failed and is tried again.
        if (error instanceof OutboundFailure && error.reason !== 'throttled') return undefined
        throw error
      })
    } catch (error) {
      release()
      throw error
    }
    // `closeAll` may have run while the address was checked: it closed only what was open then.
    if (this.#stopped) {
      release()
      throw new Error('The process is stopping: no connection may be opened')
    }
    const connection = new LiveConnection(this, url, options, release, address)
    this.#live.add(connection)
    this.changed()
    return connection
  }

  /** The states of the open connections, for the Modules page. */
  statuses(): ConnectionStatus[] {
    return [...this.#live].map(connection => connection.status())
  }

  /** Closes every connection (the process stops) and refuses new ones. Resolves once they ended. */
  async closeAll(): Promise<void> {
    this.#stopped = true
    await Promise.all([...this.#live].map(connection => connection.close()))
  }

  changed(): void {
    const statuses = this.statuses()
    const sent = JSON.stringify(statuses)
    if (sent === this.#sent) return
    this.#sent = sent
    this.#options.onChange?.(statuses)
  }

  finished(connection: LiveConnection): void {
    this.#live.delete(connection)
    this.changed()
  }

  handlerFailed(error: unknown): void {
    this.#options.onHandlerError?.(error)
  }
}
