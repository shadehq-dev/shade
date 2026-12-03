/*
 * `@shadestack/core/db`: exactly the names something outside core imports through this entry point (step 4 of the
 * inventory refactor, batch C6): the API's database client and migration runner. Core's own files reach the rest by
 * path (`kernel/db/index.ts`). A new import from outside core adds its line here.
 */
export { createDb, type Database, type DbOrTx } from '../kernel/db/client.ts'
export { runMigrations } from '../kernel/db/migrate.ts'
export { assertRunningRole, DATABASE_ROLES, databaseRolesSql, defaultPrivilegesSql, runningRoleProblems } from '../kernel/db/roles.ts'
export { markSecret, secretColumnsIn, type SecretColumn } from '../kernel/db/columns.ts'
