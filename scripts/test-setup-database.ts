import { beforeAll } from 'vitest'

/*
 * For the tests that use a database, after `test-setup.ts`: core's tables are registered for row-level security, as the
 * API's start does (`shade/exports/register-modules.ts`), so a module a test loads gets its policies beside them. Not
 * for the other tests: the tables' modules load every part's server code, providers and callbacks included.
 */
beforeAll(async () => {
  const { registerCoreTables } = await import('../shade/kernel/upgrades/row-security.ts')
  const { coreRowTables } = await import('../shade/exports/row-security.ts')
  registerCoreTables(coreRowTables())
})
