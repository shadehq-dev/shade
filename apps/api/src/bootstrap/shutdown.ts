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
  /** The deadline in milliseconds (`SHADE_STOP_GRACE_MS`). */
  graceMs: number
  exit: (code: number) => void
  log?: (line: string) => void
}

/**
 * The graceful shutdown every container role shares (decision 0004 point 13.3). The returned function does it once:
 * 1. `/health` turns 503 at once (`lifecycle.stopping`);
 * 2. the server stops taking connections and closes idle ones; requests in flight run on; open realtime streams end with a
 *    reconnect notice;
 * 3. the background work stops (in parallel with 2);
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
    const deadline = setTimeout(() => {
      say(`shutdown: ${Math.round(parts.graceMs / 1000)} seconds passed; still running: ${[...running, ...(running.size ? [] : ['closing the runtime'])].join(', ')}`)
      parts.server.closeAllConnections()
      parts.exit(1)
    }, parts.graceMs)
    // A connection that goes idle after its request ended is closed too.
    let sweep: ReturnType<typeof setTimeout> | undefined
    const closeIdle = () => {
      parts.server.closeIdleConnections()
      sweep = setTimeout(closeIdle, 250)
    }
    const served = new Promise<void>((resolve, reject) => {
      parts.server.close(error => (error ? reject(error) : resolve()))
    }).then(() => void running.delete('requests in flight'))
    closeIdle()
    parts.endRealtimeStreams()
    const worked = parts.stopRoleWork().then(() => void running.delete('background work'))
    Promise.all([served, worked]).then(() => {
      clearTimeout(sweep)
      return parts.closeRuntime()
    }).then(() => {
      clearTimeout(deadline)
      parts.exit(0)
    }, (error: unknown) => {
      clearTimeout(deadline)
      clearTimeout(sweep)
      say(`shutdown failed ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
      parts.exit(1)
    })
  }
}
