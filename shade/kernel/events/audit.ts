import { PgTransaction } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { Actor, Via } from '../actor.ts'
import type { ServiceContext } from '../context.ts'
import type { DataContext } from '../data/module-data.ts'
import { defineEvent } from './catalog.ts'
import { db } from './data.ts'
import { emitEvent } from './emit.ts'
import { AuditAction, type AuditInput } from './shared/audit.ts'

/*
 * The audit record (decision 0019 point 9, amending decision 0014 points 4 and 7): `recordAudit` and
 * `recordAuditAlone` live in the kernel and keep their names and signatures; each emits an audit record, an
 * in-transaction-only message on the bus, which the audit module's in-transaction subscriber writes to `audit_log`
 * in the same transaction. The record is not written to `events`, has no durable or immediate subscriber, no external
 * view and no webhook, and with no subscriber the kernel refuses it (it throws), never drops it.
 */

/** An audit action, checked when an entry is recorded: browser-safe, kept in `shared/audit.ts`. */
export { AuditAction }
/** One entry of the audit log as it is recorded: browser-safe, kept in `shared/audit.ts`. */
export type { AuditInput }

/** The audit record's data: the entry, who caused it, and through what. */
const AuditRecordData = z.strictObject({
  entry: z.strictObject({
    action: z.string(),
    targetType: z.string(),
    targetId: z.string().nullish(),
    summary: z.string(),
    meta: z.record(z.string(), z.unknown()).nullish()
  }),
  actor: Actor.nullable(),
  via: Via
})

/** What the audit module's in-transaction subscriber gets as the record's data. */
export type AuditRecord = z.infer<typeof AuditRecordData>

/** The audit record: an in-transaction-only message on the bus, heard by the audit module in the change's transaction. */
export const AUDIT_RECORD = 'kernel.audit.recorded'

defineEvent({
  name: AUDIT_RECORD,
  source: 'kernel',
  description: 'An audit entry: recorded in the change\'s transaction by the audit module\'s in-transaction subscriber, never stored as an event',
  transactionOnly: true,
  data: AuditRecordData
})

/**
 * Records one audit entry by `by` for `entry`, in the transaction (`ctx.db`, or `{ db: tx }`) of the change it records,
 * so the entry exists exactly when the change committed. Outside a transaction it is refused, as `emitEvent` is: open
 * one with `inTransaction` (or `db.transaction`) around the change and its entry, also for a read or an export that
 * only records an entry. The entry is emitted as an audit record on the bus and written by the audit module's
 * in-transaction subscriber in this transaction; without that subscriber the record is refused, so a change is never
 * committed unaudited.
 */
export async function recordAudit(
  ctx: DataContext,
  by: Pick<ServiceContext, 'actor' | 'via'>,
  entry: AuditInput
): Promise<void> {
  const tx = db(ctx)
  if (!(tx instanceof PgTransaction)) throw new Error(`The audit entry "${entry.action}" is recorded outside a transaction: record it in the transaction of the change it is about`)
  // A malformed action is a bug in the caller: fail loudly instead of writing an entry no filter finds.
  if (!AuditAction.safeParse(entry.action).success) throw new Error(`Invalid audit action "${entry.action}"`)
  await emitEvent(
    { ...ctx, actor: by.actor ?? null, via: by.via } as unknown as ServiceContext,
    AUDIT_RECORD,
    { type: entry.targetType, id: entry.targetId ?? '' },
    { entry, actor: by.actor ?? null, via: by.via }
  )
}

/**
 * The one exception to `recordAudit`'s rule: an entry that is the only thing SHADE writes, in a short transaction of its
 * own. For what no SHADE transaction can hold:
 * - a change Better Auth wrote through its own connection (two-factor on or off, one's own password, a passkey, a
 *   sign-out, an address confirmed with the link);
 * - an email that went (an invitation, a password or address link), or a call that was made (a breaker reset in Redis,
 *   a program stopped on its host, a token a provider would not revoke);
 * - a read or an export, where the entry is the only write (a look-up of personal data, a module's data, an update
 *   preview, a content export read in its read-only snapshot);
 * - a refusal, where nothing changed;
 * - the summary of work done in transactions of its own on purpose (a personal data erase kind by kind, cache purges
 *   queued target by target).
 * Never for a change SHADE writes in one transaction: that one's entry goes in it.
 */
export async function recordAuditAlone(ctx: DataContext, by: Pick<ServiceContext, 'actor' | 'via'>, entry: AuditInput): Promise<void> {
  await db(ctx).transaction(tx => recordAudit({ db: tx }, by, entry))
}
