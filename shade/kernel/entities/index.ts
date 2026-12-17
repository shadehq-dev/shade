// The kernel's entity declaration (RS5a): what a module declares for a thing it keeps rows of. The kernel's files
// are all front doors.
export { defineEntity, type EntityBehaviour, type EntityCheck, type EntityDeclaration, type EntityField, type EntityIndex, type EntityVerb, type PersonalDataKind } from './define.ts'
// `entityTableAccess` is not re-exported: it lives in `table-access.ts`, which imports `db/keyset.ts` (drizzle-orm),
// and this front door is imported by shared (browser) code — the admin bundle must not pull the db in.
export { entityExportOf, entityExports, registerEntityExport, resetEntityExports, type EntityExport, type EntityExportAccess } from './registry.ts'
export { validateEntities } from './validate.ts'
export { ENTITY_VERBS, entityActionsOf, entityActionNames, entityActionOf } from './permissions.ts'
