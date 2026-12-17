import { eq } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { notFound, parseInput } from '../../../../kernel/errors.ts'
import { effectiveOutboundLimit, listOutboundUse } from '../../../../kernel/outbound-limit.ts'
import { OUTBOUND_LIMIT_DEFAULT } from '../../../../kernel/outbound-errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { SetOutboundLimitInput, type OutboundCalls, type OutboundLimit } from '../shared/outbound.ts'
import { declaredCallsPerMinute, forgetCapabilityStates, outboundCallsOf } from './capabilities.ts'
import { moduleOutboundLimits } from './outbound-limits.sql.ts'
import { untrustedModules } from './untrusted.sql.ts'
import { db } from './data.ts'

/*
 * The limit on a module's calls out (decision 0011 point 13; `kernel/outbound-limit.ts`): the default, lowered by what
 * the module declares (`network.callsPerMinute`) and by an admin, never raised. `outboundLimitOf` is what
 * `moduleFetch` and the sandbox's `/egress` pass to `guardedFetch`; the Modules page lists the use beside the breakers.
 */

/** The calls a minute to each host that `plugin` may make: the lowest of the default, its declaration and an admin's. */
export async function outboundLimitOf(ctx: DataContext, plugin: string): Promise<number> {
  return outboundLimitIn({ db: db(ctx) }, plugin)
}

/** `outboundLimitOf`, read with the module's capabilities: once in `ctx`'s request or step (decision 0019 point 8.3). */
export async function outboundLimitIn(ctx: { db: DbOrTx }, plugin: string): Promise<number> {
  const { declared, admin } = await outboundCallsOf(ctx, plugin)
  return effectiveOutboundLimit(declared, admin)
}

const installedNames = async (db: DbOrTx): Promise<string[]> => [
  ...installedModules().map(plugin => plugin.name),
  ...(await db.select({ name: untrustedModules.name }).from(untrustedModules)).map(row => row.name)
]

async function limitsOf(db: DbOrTx): Promise<OutboundLimit[]> {
  const admin = new Map((await db.select().from(moduleOutboundLimits)).map(row => [row.module, row.callsPerMinute]))
  const limits: OutboundLimit[] = []
  for (const plugin of [...new Set(await installedNames(db))].sort()) {
    const declared = await declaredCallsPerMinute(db, plugin)
    limits.push({ plugin, limit: effectiveOutboundLimit(declared, admin.get(plugin)), declared, admin: admin.get(plugin) ?? null })
  }
  return limits
}

/** The modules' calls out now (calls in the last minute, calls refused in the last hour) and the limits. Permission: `packages.read`. */
export async function listOutboundCalls(ctx: ServiceContext): Promise<OutboundCalls> {
  assertCan(ctx.actor, 'packages.read')
  const limits = await limitsOf(db(ctx))
  const limitOf = new Map(limits.map(entry => [entry.plugin, entry.limit]))
  const calls = (await listOutboundUse()).map(use => ({ ...use, limit: limitOf.get(use.plugin) ?? OUTBOUND_LIMIT_DEFAULT }))
  return { defaultLimit: OUTBOUND_LIMIT_DEFAULT, calls, limits }
}

/**
 * An admin's limit for a module's calls to each host, or `null` to take it away. Permission: `packages.manage`. Never above
 * the default (VALIDATION); NOT_FOUND for a module that is not installed. Audited as `packages.outbound-limit`. Takes
 * effect at the next call (it is read at every call).
 */
export async function setOutboundLimit(ctx: ServiceContext, input: SetOutboundLimitInput): Promise<OutboundCalls> {
  assertCan(ctx.actor, 'packages.manage')
  const { plugin, callsPerMinute } = parseInput(SetOutboundLimitInput, input)
  if (!(await installedNames(db(ctx))).includes(plugin)) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    if (callsPerMinute === null) {
      await tx.delete(moduleOutboundLimits).where(eq(moduleOutboundLimits.module, plugin))
    } else {
      const updatedBy = teamMemberIdOf(ctx)
      await tx.insert(moduleOutboundLimits).values({ module: plugin, callsPerMinute, updatedBy }).onConflictDoUpdate({ target: moduleOutboundLimits.module, set: { callsPerMinute, updatedBy, updatedAt: new Date() } })
    }
    await recordAudit(inTx, ctx, {
      action: 'packages.outbound-limit',
      targetType: 'package',
      targetId: plugin,
      summary: callsPerMinute === null ? `Took away the limit on ${plugin}'s calls out` : `Limited ${plugin}'s calls out to ${callsPerMinute} a minute for each host`,
      meta: { plugin, callsPerMinute }
    })
  })
  forgetCapabilityStates(ctx)
  return listOutboundCalls(ctx)
}
