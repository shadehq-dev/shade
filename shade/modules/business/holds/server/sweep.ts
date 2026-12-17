import { and, asc, eq, inArray, lt } from 'drizzle-orm'
import { inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import { log } from '../../../../kernel/log.ts'
import { registerCoreSchedule } from '../../../../kernel/schedules/registry.ts'
import { changed, freed } from './holds.ts'
import { holdClaims, holds } from './holds.sql.ts'
import { lapseClaims } from './waitlists.ts'
import { db } from './data.ts'

/*
 * Holds' sweep (decision 0002 point 21.5): core's schedule `holds.sweep`, every minute. Apart from the holds and the
 * waitlists it works on, so neither imports the other.
 */

/** How many expired holds one sweep marks at most; the rest wait for the next run (every minute). */
const SWEEP_LIMIT = 500
/** How long an ended hold is kept before the sweep deletes it: taken holds stay, as proof. */
const ENDED_KEPT_MS = 7 * 24 * 60 * 60_000

/**
 * Marks `held` holds past their expiry as `expired` (they stopped counting at their expiry already) and empties their
 * holders, tells the pages showing their resources and the modules whose room came free (`holds.hold.freed`), lapses
 * the waitlist offers that ran out, and deletes released and expired holds and ended claims a week after they ended. At
 * most `limit` per run, the oldest first.
 */
export async function sweepHolds(ctx: ServiceContext, now = new Date(), limit = SWEEP_LIMIT): Promise<{ expired: number, lapsed: number, deleted: number }> {
  const expired = await inTransaction(ctx, async (inTx) => {
    const due = db(inTx).select({ id: holds.id }).from(holds).where(and(eq(holds.status, 'held'), lt(holds.expiresAt, now))).orderBy(asc(holds.expiresAt)).limit(limit)
    const rows = await db(inTx).update(holds).set({ status: 'expired', holders: [], endedAt: now })
      .where(and(inArray(holds.id, due), eq(holds.status, 'held'))).returning()
    const byOwner = new Map<string, string[]>()
    for (const row of rows) byOwner.set(row.owner, [...byOwner.get(row.owner) ?? [], row.resource])
    for (const [owner, resources] of byOwner) await changed(inTx, owner, resources)
    await freed(inTx, rows)
    return rows.length
  })
  const lapsed = await lapseClaims(ctx, now)
  const before = new Date(now.getTime() - ENDED_KEPT_MS)
  const oldClaims = db(ctx).select({ id: holdClaims.id }).from(holdClaims).where(and(inArray(holdClaims.status, ['accepted', 'withdrawn', 'lapsed']), lt(holdClaims.endedAt, before))).limit(limit)
  await db(ctx).delete(holdClaims).where(inArray(holdClaims.id, oldClaims))
  const old = db(ctx).select({ id: holds.id }).from(holds).where(and(inArray(holds.status, ['released', 'expired']), lt(holds.endedAt, before))).limit(limit)
  const deleted = await db(ctx).delete(holds).where(inArray(holds.id, old)).returning({ id: holds.id })
  if (expired) log.info('holds expired', { expired })
  return { expired, lapsed, deleted: deleted.length }
}

registerCoreSchedule({
  name: 'holds.sweep',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await sweepHolds(ctx)
  }
})
