// The audit part's front door for other parts' server code (decision 0003). Grows as parts move off its internals.
// `recordAudit` and `recordAuditAlone` are the kernel's since RS4b (decision 0019 point 9) and are imported from
// `kernel/events/index.ts` since RS4c: this door no longer re-exports them. The refusal recorder is the kernel's too
// since RS4d (`recordRefusal` in `kernel/events/refusals.ts`); this module is the refusal's one audit subscriber.
export { SYSTEM_ACTOR_ID, listAudit, listAuditActions } from './audit.ts'
export { subscribeRefusals } from './refusals.ts'
export { countAuditEntries, findAuditEntries, findAuditSubjects, purgeAuditLog, type AuditDistinct, type AuditFilter } from './search.ts'
export { earliestAuditDay, writeAuditExport } from './export.ts'
