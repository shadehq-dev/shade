import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createAdaptorServer } from '@hono/node-server'

/**
 * How long the API keeps an idle keep-alive connection open, and how long it waits for a request's headers. Node closes
 * an idle connection after 5 seconds by default. A proxy in front of the API (Coolify's Traefik keeps idle upstream
 * connections 90 seconds, the site's Caddy 2 minutes, nginx and AWS's load balancer about 60) may then send a request
 * on a connection the API is closing at that moment, and the request fails (ECONNRESET, a 502). So the API waits
 * longer than any of them: it is always the proxy that closes first. Node wants the headers timeout above the
 * keep-alive timeout.
 */
export interface HttpTimeouts {
  keepAliveTimeout: number
  headersTimeout: number
}

/** The timeouts for a keep-alive timeout in milliseconds (`KEEP_ALIVE_TIMEOUT_MS`): headers get one second more. */
export function httpTimeouts(keepAliveTimeoutMs: number): HttpTimeouts {
  return { keepAliveTimeout: keepAliveTimeoutMs, headersTimeout: keepAliveTimeoutMs + 1000 }
}

export interface ListenOptions {
  port: number
  hostname: string
  keepAliveTimeoutMs: number
  /**
   * True while the container drains (bootstrap/shutdown.ts): every answer then carries `Connection: close`, so a proxy
   * keeps no connection to this container for the listener's closing to cut under a request.
   */
  draining?: () => boolean
}

/**
 * The API's HTTP server with its timeouts and the drain's `Connection: close`, not yet listening. A node:http server
 * (no `createServer`, no TLS), so `attachSockets` can take its upgrades before it listens.
 */
export function createHttpServer(fetch: Parameters<typeof createAdaptorServer>[0]['fetch'], options: ListenOptions): Server {
  const server = createAdaptorServer({ fetch }) as Server
  Object.assign(server, httpTimeouts(options.keepAliveTimeoutMs))
  const { draining } = options
  // Before the app's own listener, so the header is set before the answer's head is written.
  if (draining) {
    server.prependListener('request', (_request, response) => {
      if (draining()) response.setHeader('Connection', 'close')
    })
  }
  return server
}

/** Starts listening on the options' port and host; calls `onListening` once it does. */
export function listenOn(server: Server, options: Pick<ListenOptions, 'port' | 'hostname'>, onListening?: (info: AddressInfo) => void): Server {
  server.listen(options.port, options.hostname, () => onListening?.(server.address() as AddressInfo))
  return server
}

/** Starts the API's HTTP server (src/server.ts) with its timeouts, in every container role. */
export function listen(fetch: Parameters<typeof createAdaptorServer>[0]['fetch'], options: ListenOptions, onListening?: (info: AddressInfo) => void): Server {
  return listenOn(createHttpServer(fetch, options), options, onListening)
}

type Fetch = Parameters<typeof createAdaptorServer>[0]['fetch']

/** The paths the health port answers; every other path is a 404 there. */
export const HEALTH_PORT_PATHS: readonly string[] = ['/health', '/health/live']

/** The app's fetch for the health port: the health checks only, nothing else of the app is reachable on it. */
export function healthOnly(fetch: Fetch): Fetch {
  return (request, ...rest) => HEALTH_PORT_PATHS.includes(new URL(request.url).pathname)
    ? fetch(request, ...rest)
    : new Response('Not found', { status: 404 })
}

export interface ListenersOptions extends ListenOptions {
  /** `SHADE_HEALTH_PORT`, or null for one port that listens at once. */
  healthPort: number | null
  /** True once a stop began: the API's port then never opens. */
  stopping: () => boolean
  onListening?: (name: 'api' | 'health', info: AddressInfo) => void
}

export interface Listeners {
  /** The API's own server: the one that takes module sockets, and the shutdown closes. It may not be listening yet. */
  server: Server
  /** The health port's server, with `healthPort`. */
  healthServer?: Server
  /**
   * Opens the API's port once the container is ready (start-up done, or maintenance mode, which skips it). Does nothing
   * when it is open already or a stop began first.
   */
  open: () => void
  /** Closes the health port, the last thing a stopping container does. */
  closeHealth: () => void
}

/**
 * The API's listeners (src/server.ts). Without a health port the API's port listens at once and answers 503
 * `starting` until ready. With one, `/health` and `/health/live` answer on it from the start and the API's port opens
 * only through `open()`, so a proxy that finds containers by name is refused, not answered 503, by a container still
 * starting or migrating (decision 0004 point 13.4).
 */
export function createListeners(fetch: Fetch, options: ListenersOptions): Listeners {
  const server = createHttpServer(fetch, options)
  const open = () => {
    if (options.stopping() || server.listening) return
    listenOn(server, options, info => options.onListening?.('api', info))
  }
  let healthServer: Server | undefined
  if (options.healthPort) {
    const port = options.healthPort
    healthServer = listenOn(
      createHttpServer(healthOnly(fetch), { port, hostname: options.hostname, keepAliveTimeoutMs: options.keepAliveTimeoutMs }),
      { port, hostname: options.hostname },
      info => options.onListening?.('health', info)
    )
  } else open()
  return {
    server,
    healthServer,
    open,
    closeHealth: () => {
      healthServer?.closeAllConnections()
      healthServer?.close()
    }
  }
}
