import type { ServiceContext } from '../../../../kernel/context.ts'
import { recordAuditAlone, REFUSAL_RECORDED, subscribe, type RefusalRecord } from '../../../../kernel/events/index.ts'
import { log } from '../../../../kernel/log.ts'

/*
 * Refusals on the bus (decision 0018 point 6, RS4d): the kernel's `recordRefusal` emits `kernel.refusal.recorded`, an
 * immediate-only event outside any transaction, and this subscriber is the one recorder of the audit entry: one
 * entry for the first refusal of a subject in its window, the marker on the counters port, so a flood is one entry;
 * every refusal without a window (a failed sign-in). The entry is written in a short transaction of its own
 * (`recordAuditAlone`), a refusal having no change to commit with. Registered at import, like `subscribeAudit`.
 */

/**
 * The audit module's immediate subscription to the refusal (decision 0018 point 6): applies the window rule and
 * writes the entry. A refusal that cannot be recorded is logged, never thrown: the refusal stands either way.
 */
export function subscribeRefusals(): void {
  subscribe(REFUSAL_RECORDED, 'audit.refusals', async (ctx, event) => {
    const refusal = event.data as RefusalRecord
    // emitImmediate runs its subscribers with the caller's context as it is — database and counters port included:
    // there is no transaction to be on.
    const full = ctx as ServiceContext
    if (refusal.windowMs !== null) {
      if (!full.counters) {
        log.error(`recording a ${refusal.kind} refusal once per window needs the counters`, { kind: refusal.kind, subject: refusal.subject })
        return
      }
      const window = Math.floor(new Date(event.at).getTime() / refusal.windowMs)
      const marker = await full.counters.hit(`refusal:${refusal.kind}:${refusal.subject}:${window}`, { limit: 1, windowMs: refusal.windowMs })
      if (!marker.allowed) return
    }
    const kept = refusal.reason === undefined ? refusal.meta : { ...refusal.meta, reason: refusal.reason }
    await recordAuditAlone(full, { actor: refusal.actor ?? null, via: refusal.via }, {
      action: refusal.action,
      targetType: refusal.targetType,
      targetId: refusal.targetId ?? undefined,
      summary: refusal.summary,
      ...(kept ? { meta: kept } : {})
    })
  }, { delivery: 'immediate', repair: 'a refusal that cannot be recorded is logged; the next refusal of the subject outside its window is recorded again' })
}
