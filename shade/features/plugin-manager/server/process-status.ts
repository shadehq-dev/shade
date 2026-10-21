import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import type { ProcessStatus, ProcessStatusChange } from '../../../kernel/processes/supervisor'

/*
 * Plugins' processes as each worker runs them (`plugin_process_status`, decision 0010 point 16): written by the
 * supervisor's `onStatus`, listed on the Plugins page, restarted by an admin.
 *
 * Scaffold (plugin platform, Phase 3): the signatures only. Not exported from `@shadestack/core/services` until built.
 */

/** One process on one worker, as the Plugins page lists it. */
export interface ProcessStatusView {
  plugin: string
  process: string
  holder: string
  mode: 'singleton' | 'per-instance'
  status: ProcessStatus
  restarts: number
  lastError: string | null
  lastErrorAt: string | null
  startedAt: string | null
  updatedAt: string
}

/** Writes one status change (upsert per plugin, process and holder), the error scrubbed and cut to 500 characters. */
export async function recordProcessStatus(db: DbOrTx, change: ProcessStatusChange): Promise<void> {
  void [db, change]
  // TODO(Dimitri): Upsert per holder; scrub errors; `plugins.read` and `plugins.manage`; restart via the `plugins` message
  // (plugin platform design §4.4, status table).
  throw new Error('Not built yet: recordProcessStatus')
}

/** Every plugin's processes on every worker (`plugins.read`). */
export async function listProcessStatus(ctx: ServiceContext): Promise<ProcessStatusView[]> {
  void ctx
  // TODO(Dimitri): Upsert per holder; scrub errors; `plugins.read` and `plugins.manage`; restart via the `plugins` message
  // (plugin platform design §4.4, §5 item 5).
  throw new Error('Not built yet: listProcessStatus')
}

/** An admin's Restart of a failed process (`plugins.manage`), carried to the workers by the `plugins` message. */
export async function requestProcessRestart(ctx: ServiceContext, plugin: string, process: string): Promise<void> {
  void [ctx, plugin, process]
  // TODO(Dimitri): Upsert per holder; scrub errors; `plugins.read` and `plugins.manage`; restart via the `plugins` message
  // (plugin platform design §4.4 lifecycle).
  throw new Error('Not built yet: requestProcessRestart')
}
