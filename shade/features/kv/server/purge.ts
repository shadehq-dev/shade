import { registerCoreSchedule } from '../../../kernel/schedules/registry'
import { and, eq, lt, lte } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { assertCan } from '../../../kernel/permissions'
import { installedPlugins } from '../../../kernel/plugins/loader'
import { pluginKey } from '../../../kernel/plugins/names'
import { recordAudit } from '../../audit/server'
import { retentionCutoff } from '../../retention/server'
import { pluginKvData } from './kv.sql'

/*
 * kv's purge (decision 0018; plugin platform design §3.6): a core schedule on the worker container role. It deletes the
 * keys that expired (`set(…, { ttlMs })`), and the keys of each plugin whose kv declares a retention kind
 * (`capabilities.kv.data.retention`) not written within that kind's period, by `updated_at`. Like retention's own
 * purge, it applies while a plugin is off: switching off keeps the data, so its period still applies.
 */

/** Deletes a plugin's keys not written since `before` (by `updated_at`); returns how many. */
export async function purgeKv(db: DbOrTx, plugin: string, before: Date): Promise<number> {
  return (await db.delete(pluginKvData).where(and(eq(pluginKvData.plugin, plugin), lt(pluginKvData.updatedAt, before))).returning({ key: pluginKvData.key })).length
}

/** Deletes every plugin's expired keys; returns how many. */
export async function purgeExpiredKv(db: DbOrTx, now = new Date()): Promise<number> {
  return (await db.delete(pluginKvData).where(lte(pluginKvData.expiresAt, now)).returning({ key: pluginKvData.key })).length
}

/** Each installed plugin whose kv declares a retention kind, with the kind's registered key (`<plugin>.<kind>`). */
function retainedKvPlugins(): { plugin: string, kind: string }[] {
  return installedPlugins().flatMap((plugin) => {
    const retention = plugin.capabilities?.kv?.data?.retention
    return retention ? [{ plugin: plugin.name, kind: pluginKey(plugin.name, retention) }] : []
  })
}

/**
 * The purge: expired keys, then each plugin's keys older than its declared retention kind's period. Needs
 * `settings.update` (the system runs it). Each plugin in a transaction of its own; one audit entry (`retention.purge`)
 * per plugin that lost keys to its period, with the count. Expired keys are the plugin's own doing and aren't audited.
 * Returns the counts: `expired`, and `<plugin>.<kind>` for the rest.
 */
export async function purgeKvKeys(ctx: ServiceContext, now = new Date()): Promise<Record<string, number>> {
  assertCan(ctx.actor, 'settings.update')
  const deleted: Record<string, number> = {}
  const expired = await purgeExpiredKv(ctx.db, now)
  if (expired) deleted.expired = expired
  for (const { plugin, kind } of retainedKvPlugins()) {
    try {
      await ctx.db.transaction(async (tx) => {
        const before = await retentionCutoff(tx, kind, now)
        if (!before) return
        const count = await purgeKv(tx, plugin, before)
        if (!count) return
        deleted[kind] = count
        await recordAudit(tx, ctx, {
          action: 'retention.purge',
          targetType: 'retention',
          targetId: kind,
          summary: `Deleted ${count} kv ${count === 1 ? 'key' : 'keys'} of the ${plugin} plugin kept longer than ${kind} allows`,
          meta: { count, capability: 'kv', before: before.toISOString() }
        })
      })
    } catch (error) {
      console.error(`[kv] could not purge the keys of ${plugin}`, error)
    }
  }
  return deleted
}

/** kv's purge, every 15 minutes on the worker container role, with core's other schedules. */
export const KV_PURGE_SCHEDULE = {
  name: 'kv.purge',
  intervalMs: 15 * 60 * 1000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await purgeKvKeys(ctx)
  }
}

// The worker runs it with core's other schedules (`coreSchedules`).
registerCoreSchedule(KV_PURGE_SCHEDULE)
