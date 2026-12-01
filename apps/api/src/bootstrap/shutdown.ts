import type { Lifecycle } from './lifecycle.ts'
import { log } from '@shadestack/core/services'

/** The parts of the server a shutdown uses (node:http's Server). */
export interface StoppableServer {
  close(callback: (error?: Error) => void): unknown
  closeIdleConnections(): void
  closeAllConnections(): void
}

export interface ShutdownParts {
  lifecycle: Lifecycle
  server: StoppableServer
  /** Ends the open realtime streams with a reconnect notice (http/realtime.ts). */
  endRealtimeStreams: () => void
  /** The role's background work: schedules, processes, queue consumer, the heartbeat (bootstrap/worker.ts). */
  stopRoleWork: () => Promise<void>
  /** Rebuild flush, Redis and the database pool (`runtime.close`). */
  closeRuntime: () => Promise<void>
  /** The deadline in milliseconds (`SHADE_STOP_GRACE_MS`, by role), counted from when the listener closes. */
  graceMs: number
  /** How long the server keeps serving after readiness turned 503, before it closes the listener (`SHADE_DRAIN_DELAY_MS`). */
  drainMs: number
  exit: (code: number) => void
  log?: (line: string) => void
}

/**
 * The graceful shutdown every container role shares (decision 0004 point 13.3). The returned function does it once:
 * 1. `/health` turns 503 at once (`lifecycle.stopping`) and the background work starts to stop;
 * 2. for `drainMs` the server carries on as before, taking new connections and keeping idle ones (its answers carry
 *    `Connection: close`, bootstrap/listen.ts, so a proxy's pooled connections go as they are used), so a proxy that has
 *    not yet seen readiness change does not find its pooled connection cut under a request;
 * 3. the server then stops taking connections and closes idle ones; requests in flight run on; open realtime streams
 *    end with a reconnect notice. The deadline counts from here;
 * 4. once both are done, the runtime closes and the process exits 0.
 * When the deadline comes first, it says what was still running, closes the remaining connections and exits 1. A
 * second call does nothing.
 */
export function createShutdown(parts: ShutdownParts): (signal: string) => void {
  const say = parts.log ?? ((line: string) => log.error(line))
  let begun = false
  return (signal) => {
    if (begun) return
    begun = true
    log.info(`${signal}: shutting down`)
    parts.lifecycle.stopping = true
    const running = new Set(['requests in flight', 'background work'])
    const worked = parts.stopRoleWork().then(() => void running.delete('background work'))
    let deadline: ReturnType<typeof setTimeout> | undefined
    // A connection that goes idle after its request ended is closed too.
    let sweep: ReturnType<typeof setTimeout> | undefined
    const closeIdle = () => {
      parts.server.closeIdleConnections()
      sweep = setTimeout(closeIdle, 250)
    }
    // The listener closes now, or once the drain delay has passed (a delay of 0 does it in the same tick).
    let drain: ReturnType<typeof setTimeout> | undefined
    const served = new Promise<void>((resolve, reject) => {
      const closeListener = () => {
        parts.lifecycle.closed = true
        deadline = setTimeout(() => {
          say(`shutdown: ${Math.round(parts.graceMs / 1000)} seconds passed; still running: ${[...running, ...(running.size ? [] : ['closing the runtime'])].join(', ')}`)
          parts.server.closeAllConnections()
          parts.exit(1)
        }, parts.graceMs)
        // A listener that never opened (a stop during start-up, with SHADE_HEALTH_PORT) has nothing to close.
        parts.server.close(error => (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve()))
        closeIdle()
        parts.endRealtimeStreams()
      }
      if (parts.drainMs > 0) drain = setTimeout(closeListener, parts.drainMs)
      else closeListener()
    }).then(() => void running.delete('requests in flight'))
    Promise.all([served, worked]).then(() => {
      clearTimeout(sweep)
      return parts.closeRuntime()
    }).then(() => {
      clearTimeout(deadline)
      parts.exit(0)
    }, (error: unknown) => {
      // A failure during the drain: no listener closing, deadline or sweep starts after it.
      clearTimeout(drain)
      clearTimeout(deadline)
      clearTimeout(sweep)
      say(`shutdown failed ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
      parts.exit(1)
    })
  }
}
