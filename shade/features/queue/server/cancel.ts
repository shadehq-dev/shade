import { and, eq, isNull } from 'drizzle-orm'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import { conflict } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { queueOutbox } from './queue.sql.ts'

/**
 * Takes back a job not finished, by its outbox id: the console's `queue --cancel`, for an operator or Shade Desk's queue
 * page. Its row is marked finished as `cancelled`, its data cleared, and kept for the outbox's retention as any finished
 * job is; a job with a key frees it. One already sent is skipped at its next try (`stillWaiting`), though a try running
 * now still ends. Permission: `errors.manage`, as sending a failed delivery again. CONFLICT `queue.errors.finished` when
 * it finished already or there is no such job. Audited `queue.cancel`.
 */
export async function cancelQueuedJob(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'errors.manage')
  const refused = () => conflict({ key: 'queue.errors.finished' }, 'This job has finished already, or there is no such job')
  const key = normalizeUuid(id)
  if (!key) throw refused()
  await inTransaction(ctx, async (tx) => {
    const [job] = await tx.db.update(queueOutbox).set({ finishedAt: new Date(), outcome: 'cancelled', payload: {} })
      .where(and(eq(queueOutbox.id, key), isNull(queueOutbox.finishedAt)))
      .returning({ queue: queueOutbox.queue, sentAt: queueOutbox.sentAt })
    if (!job) throw refused()
    await recordAudit(tx.db, tx, {
      action: 'queue.cancel',
      targetType: 'job',
      targetId: key,
      summary: `Cancelled a job of ${job.queue}`,
      meta: { queue: job.queue, sent: job.sentAt !== null }
    })
  })
}
