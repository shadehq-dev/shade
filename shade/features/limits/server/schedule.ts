import type { ServiceContext } from '../../../kernel/context.ts'
import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import { takeUsageSnapshot } from './limits.ts'

/** The usage snapshot (decision 0045 point 6), every 5 minutes on the worker, with core's other schedules. */
export const LIMITS_SNAPSHOT_SCHEDULE = {
  name: 'limits.snapshot',
  intervalMs: 5 * 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await takeUsageSnapshot(ctx.db, ctx.counters)
  }
}

registerCoreSchedule(LIMITS_SNAPSHOT_SCHEDULE)
