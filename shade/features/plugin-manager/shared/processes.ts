/*
 * Plugins' processes as the Plugins page shows them (decision 0010 point 16; plugin platform design §5 item 5):
 * one row per process and worker, from `GET /api/plugins/processes`. Browser-safe.
 */

/** A process's state (`plugin_process_status.status`). */
export type ProcessStatusName = 'starting' | 'running' | 'backoff' | 'failed' | 'stopped'

/** One process on one worker, as the Plugins page lists it. */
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
  updatedAt: string
  /** Its worker wrote or touched the row in the last few minutes: false for a worker that is gone. */
  seen: boolean
}
