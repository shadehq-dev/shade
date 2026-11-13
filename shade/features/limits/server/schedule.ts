import type { ServiceContext } from '../../../kernel/context.ts'
import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import { SNAPSHOT_INTERVAL_MS, takeUsageSnapshot } from './limits.ts'

/** The usage snapshot (decision 0002 point 17.6), every 5 minutes on the worker, with core's other schedules. */
export const LIMITS_SNAPSHOT_SCHEDULE = {
  name: 'limits.snapshot',
  intervalMs: SNAPSHOT_INTERVAL_MS,
  run: async (ctx: ServiceContext): Promise<void> => {
    await takeUsageSnapshot(ctx.db, ctx.counters)
  }
}

registerCoreSchedule(LIMITS_SNAPSHOT_SCHEDULE)
