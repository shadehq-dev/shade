import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { forbidden, validation } from '../../../../kernel/errors.ts'
import { assertCan, assertInPerson } from '../../../../kernel/permissions.ts'
import type { KeptSecretsCopy } from '../shared/backups.ts'
import { backupSecretsCopy } from './secrets-copy.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { inTransaction } from '../../../../kernel/context.ts'

/*
 * The owner's confirmation that a copy of APP_SECRET and the backup key is kept apart from the server (decision 0004
 * point 17). Both are generated on the first start when not set and live in the instance's volumes: a lost server
 * takes them along, and a backup restored elsewhere opens neither its files (the key) nor its sealed values
 * (APP_SECRET). The confirmation is tied to a hash of the two values the caller gives (apps/api computes it from its
 * environment; core reads none), so it stops counting once either changes. Not confirmed until someone confirms.
 */

/** The audit target of the confirmation. */
const TARGET = 'kept-secrets'

/** Whether the copy of the values `fingerprint` hashes is confirmed. No permission check: the doctor and the status read it. Null fingerprint: this container cannot tell (it has no backup key). */
export async function readKeptSecretsCopy(ctx: DataContext, fingerprint: string | null): Promise<KeptSecretsCopy> {
  if (fingerprint === null) return { known: false, confirmed: false, confirmedAt: null }
  const [row] = await db(ctx).select().from(backupSecretsCopy)
  const confirmed = row?.fingerprint === fingerprint
  return { known: true, confirmed, confirmedAt: confirmed ? row.confirmedAt.toISOString() : null }
}

/**
 * The owner confirms the copy is kept: admins only (`settings.update`), signed in themselves, never a token acting for
 * them, a module or a program. Audited; confirming the same values again changes nothing.
 */
export async function confirmKeptSecretsCopy(ctx: ServiceContext, fingerprint: string | null): Promise<KeptSecretsCopy> {
  assertCan(ctx.actor, 'settings.update')
  assertInPerson(ctx.actor)
  if (ctx.actor.token) throw forbidden({ key: 'backups.errors.keptCopyInPerson' }, 'Confirm the copy signed in yourself, not with a token')
  if (fingerprint === null) throw validation({ key: 'backups.errors.keptCopyUnknown' }, 'This container holds no backup key: confirm on the admin')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select().from(backupSecretsCopy).for('update')
    if (row?.fingerprint === fingerprint) return
    const values = { fingerprint, confirmedBy: teamMemberIdOf(ctx), confirmedAt: new Date() }
    await tx.insert(backupSecretsCopy).values({ id: true, ...values })
      .onConflictDoUpdate({ target: backupSecretsCopy.id, set: values })
    await recordAudit(inTx, ctx, { action: 'settings.update', targetType: TARGET, targetId: TARGET, summary: 'Confirmed a copy of APP_SECRET and the backup key is kept apart from the server', meta: { replaced: Boolean(row) } })
  })
  return readKeptSecretsCopy(ctx, fingerprint)
}
