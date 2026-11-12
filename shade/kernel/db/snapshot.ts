import type { Database, DbOrTx } from './index.ts'
import { log } from '../log.ts'

/** A read-only transaction in `repeatable read`, held open until `close`: every read in it sees the same database. */
export interface Snapshot {
  tx: DbOrTx
  close: () => void
}

/**
 * Opens a snapshot for a long read that streams (the audit log's and the instance's exports): one consistent view
 * however long the download takes. An error before it opened is thrown; one after it is logged under `what`.
 */
export function openSnapshot(db: Database, what: string): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    let opened = false
    db.transaction(tx => new Promise<void>((close) => {
      opened = true
      resolve({ tx, close: () => close() })
    }), { isolationLevel: 'repeatable read', accessMode: 'read only' }).catch((error: unknown) => {
      if (opened) log.error(`the snapshot of ${what} ended with an error`, { error })
      else reject(error instanceof Error ? error : new Error(String(error)))
    })
  })
}
