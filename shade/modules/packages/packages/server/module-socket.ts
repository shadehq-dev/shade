import type { ServiceContext } from '../../../../kernel/context.ts'
import { forbidden } from '../../../../kernel/errors.ts'
import type { Connection, ConnectionCloseReason } from '../../../../kernel/ports.ts'

/*
 * `moduleSocket(ctx, url, options)`, the SDK's standard WebSocket (decision 0014 point 13.6): the shape the code of
 * libraries expects (`readyState`, `send`, `close(code)`, `onopen`, `onmessage`, `onerror`, `onclose`, `addEventListener`),
 * over `ctx.connections`, so every rule of a connection holds: the host and protocol in the `streams` of the module's
 * `network` capability, every address public, the connection pinned to the one checked, no redirect, 1 MB a message,
 * and each attempt counted against the module's limit for the host. A refusal throws here, before a socket exists.
 *
 * Two things are the standard's and not a connection's: it does not reconnect (a library opens a new one with another
 * `moduleSocket`, and that attempt is counted and checked again), and it ends with a close event. A failed attempt is an
 * `error` event and a close event with code 1006, as a browser's.
 */

const CONNECTING = 0
const OPEN = 1
const CLOSING = 2
const CLOSED = 3

export interface ModuleWebSocketOptions {
  /** Subprotocols, as the standard's second argument. */
  protocols?: string[]
  /** Sent to the address's own origin only (an authorization header). */
  headers?: Record<string, string>
}

/** The close code a connection's ending reads as, when the peer gave none. */
const END_CODE: Record<ConnectionCloseReason, number> = { 'server': 1006, 'closed': 1000, 'idle': 1006, 'too-large': 1009, 'too-slow': 1008, 'protocol': 1002 }

/** A WebSocket the module's process holds (`moduleSocket`). */
export class ModuleWebSocket extends EventTarget {
  static readonly CONNECTING = CONNECTING
  static readonly OPEN = OPEN
  static readonly CLOSING = CLOSING
  static readonly CLOSED = CLOSED
  readonly CONNECTING = CONNECTING
  readonly OPEN = OPEN
  readonly CLOSING = CLOSING
  readonly CLOSED = CLOSED
  readonly url: string
  readonly protocol = ''
  readonly extensions = ''
  readonly bufferedAmount = 0
  #binaryType: 'blob' | 'arraybuffer' = 'blob'
  #state = CONNECTING
  #connection: Connection | undefined
  #onopen: ((event: Event) => void) | null = null
  #onmessage: ((event: MessageEvent) => void) | null = null
  #onerror: ((event: Event) => void) | null = null
  #onclose: ((event: CloseEvent) => void) | null = null

  constructor(url: string) {
    super()
    this.url = url
    // The `on�` handlers are listeners like any other, called in the order they were set with the others.
    this.addEventListener('open', event => this.#onopen?.(event))
    this.addEventListener('message', event => this.#onmessage?.(event as MessageEvent))
    this.addEventListener('error', event => this.#onerror?.(event))
    this.addEventListener('close', event => this.#onclose?.(event as CloseEvent))
  }

  get readyState(): number {
    return this.#state
  }

  get binaryType(): 'blob' | 'arraybuffer' {
    return this.#binaryType
  }

  set binaryType(value: 'blob' | 'arraybuffer') {
    if (value === 'blob' || value === 'arraybuffer') this.#binaryType = value
  }

  get onopen(): ((event: Event) => void) | null { return this.#onopen }
  set onopen(handler: ((event: Event) => void) | null) { this.#onopen = handler }
  get onmessage(): ((event: MessageEvent) => void) | null { return this.#onmessage }
  set onmessage(handler: ((event: MessageEvent) => void) | null) { this.#onmessage = handler }
  get onerror(): ((event: Event) => void) | null { return this.#onerror }
  set onerror(handler: ((event: Event) => void) | null) { this.#onerror = handler }
  get onclose(): ((event: CloseEvent) => void) | null { return this.#onclose }
  set onclose(handler: ((event: CloseEvent) => void) | null) { this.#onclose = handler }

  /** Sends a message (at most 1 MB). Before it is open that is an error; once it is closing or closed it is dropped, as the standard says. */
  send(data: string | ArrayBufferLike | ArrayBufferView): void {
    if (this.#state === CONNECTING) throw new DOMException('The socket is not open yet', 'InvalidStateError')
    if (this.#state !== OPEN) return
    const body = typeof data === 'string'
      ? data
      : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
    this.#connection?.send(body)
  }

  /** Closes it: a close frame with `code` (1000 by default, or 3000 to 4999). `reason` is not sent. */
  close(code?: number, _reason?: string): void {
    if (code !== undefined && code !== 1000 && !(Number.isInteger(code) && code >= 3000 && code <= 4999)) throw new RangeError('A close code is 1000 or from 3000 to 4999')
    if (this.#state === CLOSING || this.#state === CLOSED) return
    this.#state = CLOSING
    void this.#connection?.close(code).then(() => this.finish(code ?? 1000, true))
  }

  /** @internal Set by `moduleSocket` once the connection exists. */
  attach(connection: Connection): void {
    this.#connection = connection
  }

  /** @internal The connection opened. */
  opened(): void {
    if (this.#state !== CONNECTING) return
    this.#state = OPEN
    this.dispatchEvent(new Event('open'))
  }

  /** @internal A message came: text as a string, binary as an ArrayBuffer or a Blob, as `binaryType` says. */
  received(message: string | Uint8Array): void {
    if (this.#state !== OPEN) return
    const data = typeof message === 'string'
      ? message
      : this.#binaryType === 'blob' ? new Blob([message.slice()]) : message.slice().buffer
    this.dispatchEvent(new MessageEvent('message', { data }))
  }

  /** @internal An attempt failed: an `error` event, then the close event of a socket that never was clean. */
  failed(): void {
    if (this.#state === CLOSED) return
    this.dispatchEvent(new Event('error'))
    this.finish(1006, false)
  }

  /** @internal It ended, once. */
  finish(code: number, wasClean: boolean, reason = ''): void {
    if (this.#state === CLOSED) return
    this.#state = CLOSED
    this.dispatchEvent(new CloseEvent('close', { code, reason, wasClean }))
  }
}

/**
 * Opens a standard WebSocket to `url` for the module whose process `ctx` is (`ctx.connections`: a process's context only).
 * Resolves once the first attempt started, so a refusal (FORBIDDEN, counted for the module: a host the `streams` do not
 * name, `ws://`, another port, an address inside the network, the module already holding as many connections as it may)
 * or a module over its limit for the host (`OutboundFailure`, reason `throttled`) throws here. The socket then opens,
 * or ends with an `error` and a close event.
 */
export async function moduleSocket(ctx: ServiceContext, url: string | URL, options: ModuleWebSocketOptions = {}): Promise<ModuleWebSocket> {
  if (!ctx.connections) throw forbidden({ key: 'packages.errors.socketNeedsConnections' }, 'moduleSocket opens a socket for a plugin\'s process: only a process\'s context has connections')
  const socket = new ModuleWebSocket(String(url))
  const connection = await ctx.connections.open(url, {
    reconnect: false,
    ...(options.protocols ? { protocols: options.protocols } : {}),
    ...(options.headers ? { headers: options.headers } : {}),
    open: () => socket.opened(),
    message: message => socket.received(message),
    closed: info => socket.finish(info.code ?? END_CODE[info.reason], info.code !== undefined && (info.reason === 'server' || info.reason === 'closed')),
    failed: () => socket.failed()
  })
  socket.attach(connection)
  return socket
}
