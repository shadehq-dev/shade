import type { BackupRunView, KeptSecretsCopy } from '../../../backups/backups/shared/index.ts'

/** One queue on the System status page: the jobs waiting now, the oldest one's due time, and the jobs that gave up since `failedSince`. */
export interface QueueStatus {
  queue: string
  waiting: number
  oldestDueAt: string | null
  failed: number
}

/**
 * The System status page (decision 0018 point 11.8): one collector's answer, the numbers an admin (and later the fleet
 * view's status endpoint) reads to see whether the instance is well. Nothing about content, people, settings or secrets.
 */
export interface SystemStatus {
  /** When it was collected. */
  at: string
  /** Whether a worker container answered in the last two minutes, and which one last did. */
  worker: { running: boolean, lastSeenAt: string | null, worker: string | null }
  /** The start of the week the failed jobs are counted from (7 days back). */
  failedSince: string
  /** Every queue defined here or with a waiting or failed job, by name. */
  queues: QueueStatus[]
  /** The database's size (`pg_database_size`), from the usage snapshot, and the operator's limit. */
  database: { bytes: number, maxBytes: number | null }
  /** The media and private files SHADE stores (originals and variants), and the operator's limit; SHADE never measures the host's disks. */
  storage: { bytes: number, maxBytes: number | null }
  /**
   * The last backup, the last good one and whether no good one is younger than 26 hours. `enabled` false: no backup
   * target. `keptCopy`: which of APP_SECRET and the backup key SHADE generated on the first start (kept only on the
   * server), and whether the owner confirmed a copy of both is kept apart from it (`confirmKeptSecretsCopy`); not
   * confirmed until someone does.
   */
  backups: { enabled: boolean, keptCopy: KeptSecretsCopy & { generated: string[] }, last: BackupRunView | null, lastGoodAt: string | null, stale: boolean }
  /** The emails sent (bounced and complained ones too) and bounced since midnight in the site's time zone. */
  emails: { since: string, sent: number, bounced: number }
}
