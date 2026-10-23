import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'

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
}

/**
 * Starts the API's HTTP server (src/server.ts) with its timeouts, in every container role. Calls `onListening` once
 * it listens.
 */
export function listen(fetch: Parameters<typeof serve>[0]['fetch'], options: ListenOptions, onListening?: (info: AddressInfo) => void): Server {
  // `serve` makes a plain node:http server unless told otherwise (no `createServer`, no TLS).
  const server = serve({ fetch, port: options.port, hostname: options.hostname }, onListening) as Server
  Object.assign(server, httpTimeouts(options.keepAliveTimeoutMs))
  return server
}
