import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { MetricsRegistry } from '@shadestack/core/services'

/**
 * The metrics endpoint (decision 0018 point 11.4): a second, tiny HTTP server on a port of its own, serving `GET /metrics`
 * in the Prometheus text format (version 0.0.4) and nothing else. Off unless `SHADE_METRICS_PORT` is set
 * (`config.metrics`). The deploy template never publishes the port and gives it no domain; the bearer token
 * (`SHADE_METRICS_TOKEN`) is asked as well, and compared in constant time.
 */

export const METRICS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

/** Whether `header` is `Bearer <token>` with the right token: both are hashed, so the comparison takes the same time whatever differs. */
export function bearerMatches(header: string | undefined, token: string): boolean {
  const given = /^Bearer (.+)$/i.exec(header ?? '')?.[1] ?? ''
  const digest = (text: string) => createHash('sha256').update(text).digest()
  // Always compared, so a missing token takes as long as a wrong one.
  const same = timingSafeEqual(digest(given), digest(token))
  return same && given.length > 0
}

export interface MetricsServerOptions {
  port: number
  hostname: string
  token: string
  registry: MetricsRegistry
  /** A collector that failed or ran out of time (logged by the caller). */
  onCollectorError?: (collector: string, error: unknown) => void
}

export interface MetricsServer {
  server: Server
  /** Stops listening and closes the connections. */
  stop(): Promise<void>
}

/** Starts the endpoint. Resolves once it listens; rejects when the port cannot be taken. */
export function startMetricsServer(options: MetricsServerOptions): Promise<MetricsServer> {
  const server = createServer((request, response) => {
    const answer = (status: number, body: string, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers })
      response.end(body)
    }
    // Only the path counts, never a query string.
    const path = (request.url ?? '').split('?')[0]
    if (path !== '/metrics') return answer(404, 'Not found\n')
    if (!bearerMatches(request.headers.authorization, options.token)) return answer(401, 'Unauthorized\n', { 'www-authenticate': 'Bearer' })
    if (request.method !== 'GET') return answer(405, 'Method not allowed\n', { allow: 'GET' })
    options.registry.render({ onError: options.onCollectorError }).then(
      body => answer(200, body, { 'content-type': METRICS_CONTENT_TYPE }),
      () => answer(500, 'The metrics could not be written\n')
    )
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, options.hostname, () => {
      server.off('error', reject)
      resolve({
        server,
        stop: () => new Promise<void>((done) => {
          server.close(() => done())
          server.closeAllConnections()
        })
      })
    })
  })
}
