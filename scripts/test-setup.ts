import { beforeAll } from 'vitest'

/*
 * Every test file of the unit and db projects (vitest.config.ts): passwords are hashed at N=2^12 instead of 2^17, so
 * the hundreds of sign-ins in the tests take milliseconds instead of half a second and 128 MiB each. Hashes keep their
 * own N, and `crypto.test.ts` checks the production cost. Never used outside the tests.
 *
 * The logger (decision 0018 point 11) writes nowhere in tests; a test that reads the lines sets its own writer with
 * `configureLog({ write })` and undoes it with what that returns.
 *
 * The modules' permissions are registered as the API's start does (`shade/exports/register-modules.ts`), so a test of a
 * service or of `decide` needs no start of its own; `resetPermissions` keeps them.
 *
 * Imported in a hook, after the test file's own imports: a file that replaces `node:crypto` (`vi.mock`) must load
 * crypto.ts itself, with its replacement.
 */
beforeAll(async () => {
  const { setPasswordHashCostForTests } = await import('../shade/kernel/passwords.ts')
  setPasswordHashCostForTests(2 ** 12)
  const { configureLog } = await import('../shade/kernel/log.ts')
  configureLog({ write: () => {} })
  const { registerModulePermissions } = await import('../shade/kernel/permissions.ts')
  const { MODULE_PERMISSIONS } = await import('../shade/exports/permissions.ts')
  registerModulePermissions(MODULE_PERMISSIONS)
})
