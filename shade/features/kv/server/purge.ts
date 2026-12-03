import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import { and, eq, like, lt, lte, not } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { registerCapabilityPurge } from '../../retention/server/index.ts'
import { pluginKvData } from './kv.sql.ts'
import { ADMIN_KV_PREFIX } from './admin-values.ts'
import { db, own } from './data.ts'

/*
 * kv's purge (decision 0017; plugin platform design §3.6): a core schedule on the worker container role deletes the
 * keys that expired (`set(…, { ttlMs })`). The keys of each plugin whose kv declares a retention kind
 * (`capabilities.kv.data.retention`), not written within that kind's period (by `updated_at`), go with retention's own
 * purge, also while the plugin is off: switching off keeps the data, so its period still applies.
 */

/**
 * Deletes a plugin's keys not written since `before` (by `updated_at`); returns how many. An admin's own values for the
 * plugin's admin page stay: they are core's, not the plugin's data (review F3).
 */
async function purgeKv(db: DbOrTx, plugin: string, before: Date): Promise<number> {
  return (await db.delete(pluginKvData).where(and(
    eq(pluginKvData.plugin, plugin),
    lt(pluginKvData.updatedAt, before),
    not(like(pluginKvData.key, `${ADMIN_KV_PREFIX}%`))
  )).returning({ key: pluginKvData.key })).length
}

/** Deletes every plugin's expired keys; returns how many. */
async function purgeExpiredKv(db: DbOrTx, now = new Date()): Promise<number> {
  return (await db.delete(pluginKvData).where(lte(pluginKvData.expiresAt, now)).returning({ key: pluginKvData.key })).length
}

// A plugin's keys under the retention kind its kv declares go with that kind's period, in retention's own purge.
registerCapabilityPurge({ capability: 'kv', noun: count => (count === 1 ? 'kv key' : 'kv keys'), purge: own(purgeKv) })

/**
 * The purge of the keys that expired (`set(…, { ttlMs })`): the plugin's own doing, not audited. Needs
 * `settings.update` (the system runs it). Returns `{ expired }` when any went. (The keys a retention kind limits go
 * with retention's purge, `registerCapabilityPurge`.)
 */
export async function purgeKvKeys(ctx: ServiceContext, now = new Date()): Promise<Record<string, number>> {
  assertCan(ctx.actor, 'settings.update')
  const expired = await purgeExpiredKv(db(ctx), now)
  return expired ? { expired } : {}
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
