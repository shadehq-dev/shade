import { registerCoreSchedule } from '../../../kernel/schedules/registry'
import type { ServiceContext } from '../../../kernel/context'
import { assertCan } from '../../../kernel/permissions'
import { installedPlugins } from '../../../kernel/plugins/loader'
import { pluginKey } from '../../../kernel/plugins/names'
import { recordAudit } from '../../audit/server'
import { retentionCutoff } from '../../retention/server'
import { purgeFiles } from './files'

/*
 * Private files' purge (decision 0018; plugin platform design §3.6), as kv's: each plugin whose `files` declares a
 * retention kind loses the files written before that kind's period (by `created_at`), also while it is off.
 */

/** Each installed plugin whose files declare a retention kind, with the kind's registered key (`<plugin>.<kind>`). */
function retainedFilePlugins(): { plugin: string, kind: string }[] {
  return installedPlugins().flatMap((plugin) => {
    const retention = plugin.capabilities?.files?.data?.retention
    return retention ? [{ plugin: plugin.name, kind: pluginKey(plugin.name, retention) }] : []
  })
}

/**
 * The purge. Needs `settings.update` (the system runs it). Each plugin in a transaction of its own; one audit entry
 * (`retention.purge`) per plugin that lost files, with the count. Returns the counts by `<plugin>.<kind>`.
 */
export async function purgePluginFiles(ctx: ServiceContext, now = new Date()): Promise<Record<string, number>> {
  assertCan(ctx.actor, 'settings.update')
  const deleted: Record<string, number> = {}
  for (const { plugin, kind } of retainedFilePlugins()) {
    try {
      await ctx.db.transaction(async (tx) => {
        const before = await retentionCutoff(tx, kind, now)
        if (!before) return
        const count = await purgeFiles(tx, plugin, before)
        if (!count) return
        deleted[kind] = count
        await recordAudit(tx, ctx, {
          action: 'retention.purge',
          targetType: 'retention',
          targetId: kind,
          summary: `Deleted ${count} private ${count === 1 ? 'file' : 'files'} of the ${plugin} plugin kept longer than ${kind} allows`,
          meta: { count, capability: 'files', before: before.toISOString() }
        })
      })
    } catch (error) {
      console.error(`[files] could not purge the files of ${plugin}`, error)
    }
  }
  return deleted
}

/** The purge, every hour on the worker container role, with core's other schedules. */
export const FILES_PURGE_SCHEDULE = {
  name: 'files.purge',
  intervalMs: 60 * 60 * 1000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await purgePluginFiles(ctx)
  }
}

// The worker runs it with core's other schedules (`coreSchedules`).
registerCoreSchedule(FILES_PURGE_SCHEDULE)
