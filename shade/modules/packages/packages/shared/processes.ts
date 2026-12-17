/*
 * Modules' processes as the Modules page shows them (decision 0013 point 12; module platform design §5 item 5):
 * one row per process and worker, from `GET /api/packages/processes`. Browser-safe.
 */

import type { ConnectionStatus } from '../../../../kernel/ports.ts'

/** A process's state (`module_process_status.status`). */
export type ProcessStatusName = 'starting' | 'running' | 'backoff' | 'failed' | 'stopped'

/** One process on one worker, as the Modules page lists it. */
export interface ProcessStatusView {
  plugin: string
  process: string
  /** The worker (host name + pid + a random part). */
  holder: string
  mode: 'singleton' | 'per-instance'
  status: ProcessStatusName
  restarts: number
  /** Scrubbed, at most 500 characters. */
  lastError: string | null
  lastErrorAt: string | null
  startedAt: string | null
  /** Beside the status: "standby on <holder>" for a singleton another worker runs, "lease lost: …". */
  note: string | null
  /** Its long-lived connections and their states (decision 0014 point 13.4). */
  connections: ConnectionStatus[]
  updatedAt: string
  /** Its worker wrote or touched the row in the last few minutes: false for a worker that is gone. */
  seen: boolean
}
