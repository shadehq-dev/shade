import { sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { REFUSAL_RECORDED, subscribe, type RefusalRecord } from '../../../../kernel/events/index.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { db } from './data.ts'
import { moduleRefusals, permissionRefusals } from './errors.sql.ts'

/*
 * The surge counts of the refusals on the bus (decision 0018 point 6, RS4d): the kernel's `recordRefusal` emits
 * `kernel.refusal.recorded`, and this immediate subscriber keeps the exact count of every permission refusal per account and
 * per plugin acting as itself, per hour, in `permission_refusals` and `module_refusals`, which the `permission-refusals`
 * and `package-refusals` alert rules read. The audit entry for the hour's first is the audit module's subscriber's.
 * Registered at import, like the error event's declaration in `errors.ts`.
 */

const HOUR_MS = 60 * 60 * 1000
const hourOf = (date: Date) => new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS)

/** One more refusal of the account this hour; true for the hour's first. Nothing for an id that is no account. */
async function countForAccount(handle: DbOrTx, actor: { id: string }, action: string, now: Date): Promise<boolean> {
  const id = normalizeUuid(actor.id)
  if (!id) return false
  const [row] = await handle.insert(permissionRefusals).values({ actorId: id, hour: hourOf(now), count: 1, lastAction: action, lastAt: now })
    .onConflictDoUpdate({ target: [permissionRefusals.actorId, permissionRefusals.hour], set: { count: sql`${permissionRefusals.count} + 1`, lastAction: action, lastAt: now } })
    .returning({ count: permissionRefusals.count })
  return row?.count === 1
}

/** One more refusal of the module this hour; true for the hour's first. */
async function countForModule(handle: DbOrTx, plugin: string, action: string, now: Date): Promise<boolean> {
  if (!plugin) return false
  const [row] = await handle.insert(moduleRefusals).values({ module: plugin.slice(0, 100), hour: hourOf(now), count: 1, lastAction: action, lastAt: now })
    .onConflictDoUpdate({ target: [moduleRefusals.module, moduleRefusals.hour], set: { count: sql`${moduleRefusals.count} + 1`, lastAction: action, lastAt: now } })
    .returning({ count: moduleRefusals.count })
  return row?.count === 1
}

/**
 * The errors module's immediate subscription to the refusal (decision 0018 point 6): counts a permission or a plugin
 * refusal in its hour, for the surge rules. A count that cannot be kept is logged, never thrown: the refusal stands
 * either way.
 */
export function subscribeRefusals(): void {
  subscribe(REFUSAL_RECORDED, 'errors.refusals', async (ctx, event) => {
    const refusal = event.data as RefusalRecord
    if (refusal.kind !== 'permission' && refusal.kind !== 'package') return
    // emitImmediate runs its subscribers with the caller's context as it is — database included: there is no
    // transaction to be on.
    const full = ctx as ServiceContext
    const now = new Date(event.at)
    // The refused action is in the entry's `meta` (`action` is the audit action, `refusal.permission`).
    const action = ((refusal.meta as { action?: unknown } | null)?.action ?? refusal.action).toString().slice(0, 200)
    const handle = db(full)
    if (refusal.kind === 'permission') {
      if (refusal.actor) await countForAccount(handle, refusal.actor, action, now)
    } else {
      await countForModule(handle, refusal.subject, action, now)
    }
  }, { delivery: 'immediate', repair: 'the surge rules read the counts per hour; the next refusal of the hour counts again' })
}
