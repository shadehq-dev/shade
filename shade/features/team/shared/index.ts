// The team part's browser-safe front door for other parts (decision 0003): the admin's themes, and a role's grants as
// the screens read them (`roleView`).
export * from './appearance.ts'
export * from './pinned-pages.ts'
export { roleView, type RoleView } from './roles.ts'
