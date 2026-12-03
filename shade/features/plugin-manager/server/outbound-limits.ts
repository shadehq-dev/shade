import { eq } from 'drizzle-orm'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { notFound, parseInput } from '../../../kernel/errors.ts'
import { effectiveOutboundLimit, listOutboundUse } from '../../../kernel/outbound-limit.ts'
import { OUTBOUND_LIMIT_DEFAULT } from '../../../kernel/outbound-errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { SetOutboundLimitInput, type OutboundCalls, type OutboundLimit } from '../shared/outbound.ts'
import { declaredCallsPerMinute, forgetCapabilityStates, outboundCallsOf } from './capabilities.ts'
import { pluginOutboundLimits } from './outbound-limits.sql.ts'
import { untrustedPlugins } from './untrusted.sql.ts'
import { db } from './data.ts'

/*
 * The limit on a plugin's calls out (decision 0011 point 13; `kernel/outbound-limit.ts`): the default, lowered by what
 * the plugin declares (`network.callsPerMinute`) and by an admin, never raised. `outboundLimitOf` is what
 * `pluginFetch` and the sandbox's `/egress` pass to `guardedFetch`; the Plugins page lists the use beside the breakers.
 */

/** The calls a minute to each host that `plugin` may make: the lowest of the default, its declaration and an admin's. */
export async function outboundLimitOf(ctx: DataContext, plugin: string): Promise<number> {
  return outboundLimitIn({ db: db(ctx) }, plugin)
}

/** `outboundLimitOf`, read with the plugin's capabilities: once in `ctx`'s request or step (decision 0019 point 8.3). */
export async function outboundLimitIn(ctx: { db: DbOrTx }, plugin: string): Promise<number> {
  const { declared, admin } = await outboundCallsOf(ctx, plugin)
  return effectiveOutboundLimit(declared, admin)
}

const installedNames = async (db: DbOrTx): Promise<string[]> => [
  ...installedPlugins().map(plugin => plugin.name),
  ...(await db.select({ name: untrustedPlugins.name }).from(untrustedPlugins)).map(row => row.name)
]

async function limitsOf(db: DbOrTx): Promise<OutboundLimit[]> {
  const admin = new Map((await db.select().from(pluginOutboundLimits)).map(row => [row.plugin, row.callsPerMinute]))
  const limits: OutboundLimit[] = []
  for (const plugin of [...new Set(await installedNames(db))].sort()) {
    const declared = await declaredCallsPerMinute(db, plugin)
    limits.push({ plugin, limit: effectiveOutboundLimit(declared, admin.get(plugin)), declared, admin: admin.get(plugin) ?? null })
  }
  return limits
}

/** The plugins' calls out now (calls in the last minute, calls refused in the last hour) and the limits. Permission: `plugins.read`. */
export async function listOutboundCalls(ctx: ServiceContext): Promise<OutboundCalls> {
  assertCan(ctx.actor, 'plugins.read')
  const limits = await limitsOf(db(ctx))
  const limitOf = new Map(limits.map(entry => [entry.plugin, entry.limit]))
  const calls = (await listOutboundUse()).map(use => ({ ...use, limit: limitOf.get(use.plugin) ?? OUTBOUND_LIMIT_DEFAULT }))
  return { defaultLimit: OUTBOUND_LIMIT_DEFAULT, calls, limits }
}

/**
 * An admin's limit for a plugin's calls to each host, or `null` to take it away. Permission: `plugins.manage`. Never above
 * the default (VALIDATION); NOT_FOUND for a plugin that is not installed. Audited as `plugins.outbound-limit`. Takes
 * effect at the next call (it is read at every call).
 */
export async function setOutboundLimit(ctx: ServiceContext, input: SetOutboundLimitInput): Promise<OutboundCalls> {
  assertCan(ctx.actor, 'plugins.manage')
  const { plugin, callsPerMinute } = parseInput(SetOutboundLimitInput, input)
  if (!(await installedNames(db(ctx))).includes(plugin)) throw notFound({ key: 'pluginManager.errors.pluginNotFound' }, 'Plugin not found')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    if (callsPerMinute === null) {
      await tx.delete(pluginOutboundLimits).where(eq(pluginOutboundLimits.plugin, plugin))
    } else {
      const updatedBy = teamMemberIdOf(ctx)
      await tx.insert(pluginOutboundLimits).values({ plugin, callsPerMinute, updatedBy }).onConflictDoUpdate({ target: pluginOutboundLimits.plugin, set: { callsPerMinute, updatedBy, updatedAt: new Date() } })
    }
    await recordAudit(inTx, ctx, {
      action: 'plugins.outbound-limit',
      targetType: 'plugin',
      targetId: plugin,
      summary: callsPerMinute === null ? `Took away the limit on ${plugin}'s calls out` : `Limited ${plugin}'s calls out to ${callsPerMinute} a minute for each host`,
      meta: { plugin, callsPerMinute }
    })
  })
  forgetCapabilityStates(ctx)
  return listOutboundCalls(ctx)
}
