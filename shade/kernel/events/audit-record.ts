import { PgTransaction } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { Actor, Via } from '../actor.ts'
import type { ServiceContext } from '../context.ts'
import type { DataContext } from '../data/module-data.ts'
import { currentRequestId } from '../log-context.ts'
import { defineEvent } from './catalog.ts'
import { db } from './data.ts'
import type { EventPrincipal, ShadeEvent } from './shared/events.ts'
import { AuditAction, type AuditInput } from './shared/audit.ts'
import { IN_TRANSACTION_SUBSCRIBERS, subscribersOf } from './subscriptions.ts'

/*
 * The audit record (decision 0019 point 9, amending decision 0014 points 4 and 7): an in-transaction-only message on
 * the bus with the entry, who caused it, the request and the parent event. It is not written to `events`, has no
 * durable or immediate subscriber, no external view and no webhook. The audit module subscribes to it and writes
 * `audit_log` in the change's transaction; with no subscriber the record is refused (it throws), never dropped.
 *
 * This file is a leaf of the bus (it imports no emitter), so `emit.ts` records an event's audit line through it and
 * `audit.ts` offers `recordAudit` and `recordAuditAlone` over it, without a cycle between the two.
 */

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
 * Runs the audit record's in-transaction subscribers for `entry` by `by`, in the transaction `ctx` is on, in
 * registration order, and gives the record back. Refused outside a transaction SHADE runs, for a malformed action,
 * and with no in-transaction subscriber (the kernel refuses the record, it never drops it).
 */
export async function deliverAuditRecord(
  ctx: DataContext,
  by: Pick<ServiceContext, 'actor' | 'via'>,
  entry: AuditInput,
  causedBy: EventPrincipal | null,
  requestId: string | null
): Promise<ShadeEvent> {
  const tx = db(ctx)
  if (!(tx instanceof PgTransaction)) throw new Error(`The audit entry "${entry.action}" is recorded outside a transaction: record it in the transaction of the change it is about`)
  // A malformed action is a bug in the caller: fail loudly instead of writing an entry no filter finds.
  if (!AuditAction.safeParse(entry.action).success) throw new Error(`Invalid audit action "${entry.action}"`)
  const fits = AuditRecordData.safeParse({ entry, actor: by.actor ?? null, via: by.via })
  if (!fits.success) throw new Error(`The data of ${AUDIT_RECORD} does not fit its declaration: ${fits.error.message}`)
  const subscribers = subscribersOf(AUDIT_RECORD).filter(subscriber => subscriber.delivery === 'transaction')
  if (!subscribers.length) throw new Error(`The ${AUDIT_RECORD} record has no in-transaction subscriber (IN_TRANSACTION_SUBSCRIBERS holds ${IN_TRANSACTION_SUBSCRIBERS.join(', ')}): load the module that subscribes, or the change is refused rather than recorded unseen`)
  const record: ShadeEvent = {
    id: globalThis.crypto.randomUUID(),
    name: AUDIT_RECORD,
    source: 'kernel',
    subject: { type: entry.targetType, id: entry.targetId ?? '' },
    at: new Date().toISOString(),
    causedBy,
    requestId,
    data: fits.data
  }
  for (const subscriber of subscribers) await subscriber.handle(ctx as unknown as ServiceContext, record)
  return record
}

/** The request id an audit record made now carries. */
export function auditRequestId(ctx: DataContext): string | null {
  return (ctx as { requestId?: string }).requestId ?? currentRequestId() ?? null
}
