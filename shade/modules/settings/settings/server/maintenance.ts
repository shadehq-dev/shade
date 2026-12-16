import { eq } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import { advisoryLock, type DbOrTx } from '../../../../kernel/db/index.ts'
import { forbidden, parseInput } from '../../../../kernel/errors.ts'
import { MAINTENANCE_OFF, maintenanceState, setMaintenance, type StoredMaintenance } from '../../../../kernel/maintenance.ts'
import { assertCan, assertSignedIn } from '../../../../kernel/permissions.ts'
import { MaintenanceMessage, SetMaintenanceInput, type MaintenanceInfo } from '../shared/maintenance.ts'
import { maintenance } from './maintenance.sql.ts'
import { inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Maintenance mode's switch (decision 0004 point 14.1): one row owned by settings, audited (`maintenance.on`,
 * `maintenance.off`) and announced on the `maintenance` channel. Every container follows it (apps/api's
 * bootstrap/follow.ts, every 5 seconds too); `kernel/maintenance.ts` holds what each container last read, and the API's
 * gate, the scheduler, the queue consumer, the processes and the rebuild trigger act on it. An admin switches it in the
 * admin (`maintenance.manage`, the admin role only); the console command and a restore switch it as the system.
 */

const ROW_ID = 1

/** The switch as Postgres holds it (off without a row). */
export async function readMaintenance(db: DbOrTx): Promise<StoredMaintenance> {
  const [row] = await db.select().from(maintenance).where(eq(maintenance.id, ROW_ID))
  if (!row?.on) return MAINTENANCE_OFF
  return { on: true, message: row.message, since: row.since?.toISOString() ?? null, by: row.byName }
}

/**
 * Reads the switch and sets this container's (`kernel/maintenance.ts`): at start, after each change, when another
 * container announces one (`maintenance`) and at the 5-second re-read.
 */
export async function refreshMaintenance(ctx: DataContext): Promise<void> {
  setMaintenance(await readMaintenance(db(ctx)))
}

/**
 * Maintenance mode as this container sees it, for the admin's banner and Settings. Any signed-in team member: while it
 * is on, only admins get this far (the API's gate refuses the others first).
 */
export async function getMaintenance(ctx: ServiceContext): Promise<MaintenanceInfo> {
  assertSignedIn(ctx.actor)
  const { forced } = maintenanceState()
  return { ...await readMaintenance(db(ctx)), forced }
}

/** Writes the row, audits and announces the change; nothing when the state and the message are what they were. */
async function write(ctx: ServiceContext, on: boolean, message: string | null): Promise<boolean> {
  const changed = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // One switch at a time.
    await advisoryLock(tx, 'maintenance')
    const before = await readMaintenance(tx)
    if (before.on === on && (!on || before.message === message)) return false
    const values = on
      ? { on, message, since: before.on && before.since ? new Date(before.since) : new Date(), byName: before.on ? before.by : ctx.actor?.name ?? null, updatedBy: teamMemberIdOf(ctx) }
      : { on, message: null, since: null, byName: null, updatedBy: teamMemberIdOf(ctx) }
    await tx.insert(maintenance).values({ id: ROW_ID, ...values })
      .onConflictDoUpdate({ target: maintenance.id, set: { ...values, updatedAt: new Date() } })
    await recordAudit(inTx, ctx, {
      action: on ? 'maintenance.on' : 'maintenance.off',
      targetType: 'maintenance',
      targetId: 'instance',
      summary: !on ? 'Switched maintenance mode off' : before.on ? 'Changed the maintenance message' : 'Switched maintenance mode on',
      ...(on ? { meta: { message } } : {})
    })
    return true
  })
  if (changed) {
    await refreshMaintenance(ctx)
    announce(ctx, 'maintenance', on ? 'on' : 'off')
  }
  return changed
}

/**
 * Switches maintenance mode on or off, or changes its message while it is on.
 * - Permission: `maintenance.manage` (the admin role only, never a custom role's, a token's, a module's or MCP's).
 * - The message is plain text, at most 200 characters, one line, without `<` or `>`; it is dropped when switching off.
 * - Audit `maintenance.on` (also for a new message) / `maintenance.off`; nothing is written when nothing changes.
 * - Then this container reads it again and the others hear it (`maintenance` message).
 */
export async function setMaintenanceMode(ctx: ServiceContext, input: SetMaintenanceInput): Promise<MaintenanceInfo> {
  assertCan(ctx.actor, 'maintenance.manage')
  const { on, message } = parseInput(SetMaintenanceInput, input)
  await write(ctx, on, on && message ? message : null)
  return getMaintenance(ctx)
}

/**
 * The same switch for the console command (`node console/maintenance.mjs on|off`) and a restore (decision 0004 points 14.4
 * and 5): as the system, never a person or a module (FORBIDDEN otherwise). Returns whether anything changed.
 */
export async function switchMaintenanceAsSystem(ctx: ServiceContext, on: boolean, message: string | null = null): Promise<boolean> {
  if (ctx.actor?.role !== 'system') throw forbidden({ key: 'common.errors.forbidden' }, 'Only the console switches maintenance mode as the system')
  const text = on && message ? parseInput(MaintenanceMessage, message) : null
  return write(ctx, on, text || null)
}
