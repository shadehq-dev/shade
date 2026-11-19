import type { SocketStatus } from '@shadestack/tree'

/*
 * The islands' sockets in the browser (decision 0011 point 21.6): a plugin's WebSocket route of the account API
 * (`/api/v1/account/<plugin><path>`, decision 0011 point 21), opened with the visitor's cookies by `listenSocket`. A chunk
 * of its own, loaded only on a page whose islands listen to a socket (`island.ts`, `loadSocket`).
 *
 * The connection comes back by itself after it drops, waiting 1 s, then twice as long each time up to 30 s, with a
 * little jitter so a restarted container is not met by every page at once. It does not come back when the plugin or
 * SHADE has said no (a message it refused, a lost ability or a switched-off feature), and gives up after
 * `MAX_ATTEMPTS` tries in a row that never opened. Messages are JSON `{ type, data }` text, as the server's.
 */

/** What an island hears of a connection. */
export interface SocketEvents {
  status: (status: SocketStatus) => void
  /** A message came: its type (its data is the plugin's and not bound into the island, see `listenSocket`). */
  message: (type: string) => void
}

export interface SocketLink {
  /** Sends text on the open connection; false when it is not open. */
  send: (text: string) => boolean
  /** Ends the connection for good, with no reconnecting. */
  close: () => void
}

/** The close codes after which it does not come back: the end the plugin chose, a refused message, a lost right, a switch off. */
const FINAL = new Set([1000, 1003, 1007, 1008, 1009, 4403, 4404])
const FIRST_WAIT_MS = 1000
const MAX_WAIT_MS = 30_000
/** Tries in a row that never opened before it says `failed`. */
export const MAX_ATTEMPTS = 8

/** How long to wait before the `attempt`th try (from 1), with jitter in `[0.5, 1)` of the step. */
export function backoff(attempt: number, random: () => number = Math.random): number {
  return Math.round(Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (attempt - 1)) * (0.5 + random() / 2))
}

/** A plugin socket's address: `ws://` or `wss://` as the account API's, the path's `:params` filled in. */
export function socketAddress(base: string, plugin: string, path: string, params: Readonly<Record<string, unknown>>): string {
  const filled = path.replace(/\/:([A-Za-z][A-Za-z0-9]*)/g, (_, name: string) => `/${encodeURIComponent(String(params[name] ?? ''))}`)
  const url = new URL(`${base}/api/v1/account/${plugin}${filled}`, globalThis.location?.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}

export function openSocket(address: string, events: SocketEvents, options: { schedule?: (run: () => void, ms: number) => () => void } = {}): SocketLink {
  const Socket = globalThis.WebSocket as typeof WebSocket | undefined
  const schedule = options.schedule ?? ((run, ms) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  })
  let socket: WebSocket | null = null
  let cancel: (() => void) | null = null
  let ended = false
  let attempts = 0
  const connect = () => {
    cancel = null
    events.status('connecting')
    const current = new Socket!(address)
    socket = current
    let opened = false
    current.addEventListener('open', () => {
      opened = true
      attempts = 0
      events.status('open')
    })
    current.addEventListener('message', (event) => {
      try {
        const body: unknown = JSON.parse(String(event.data))
        const type = body && typeof body === 'object' ? (body as { type?: unknown }).type : undefined
        if (typeof type === 'string') events.message(type)
      } catch {
        // Not a message of the protocol: nothing is told.
      }
    })
    current.addEventListener('close', (event) => {
      if (ended || socket !== current) return
      socket = null
      if (FINAL.has(event.code)) {
        events.status(event.code === 1000 ? 'closed' : 'failed')
        return
      }
      if (!opened) attempts++
      if (attempts >= MAX_ATTEMPTS) {
        events.status('failed')
        return
      }
      events.status('connecting')
      cancel = schedule(connect, backoff(Math.max(attempts, 1)))
    })
  }
  if (!Socket) {
    // Nothing to open (a server, an old browser): the island shows what it was given.
    events.status('failed')
    return { send: () => false, close: () => {} }
  }
  connect()
  return {
    send: (text) => {
      if (socket?.readyState !== 1) return false
      socket.send(text)
      return true
    },
    close: () => {
      ended = true
      cancel?.()
      socket?.close(1000)
      socket = null
    }
  }
}

/** What an island holds of a socket it listens to. */
export interface Listening {
  send: (type: string, data: object) => boolean
  close: () => void
}

/** The most a message sent on a socket may be: the server's limit (decision 0011 point 21.3). */
const MESSAGE_BYTES = 64 * 1024

/**
 * What an island's `listenSocket` keeps in its socket state, and what it does as the connection goes: `heard` gets the
 * state (`{ status, count, type }`), `then` runs after each message and when the connection is back after a drop (something
 * may have changed meanwhile). `open` is the default `openSocket` unless the island was given another.
 */
export function listenSocket(
  address: string,
  open: ((address: string, events: SocketEvents) => SocketLink) | undefined,
  island: { heard: (heard: { status: SocketStatus, count: number, type: string }) => void, then: () => void }
): Listening {
  let heard = { status: 'connecting' as SocketStatus, count: 0, type: '' }
  let wasOpen = false
  const tell = (changes: Partial<typeof heard>) => {
    heard = { ...heard, ...changes }
    island.heard(heard)
  }
  tell({})
  const link = (open ?? openSocket)(address, {
    status: (status) => {
      tell({ status })
      if (status === 'open' && wasOpen) island.then()
      if (status === 'open') wasOpen = true
    },
    message: (type) => {
      tell({ count: heard.count + 1, type })
      island.then()
    }
  })
  return {
    send: (type, data) => {
      const text = JSON.stringify(Object.keys(data).length ? { type, data } : { type })
      return text.length <= MESSAGE_BYTES && link.send(text)
    },
    close: () => link.close()
  }
}
