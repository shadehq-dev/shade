import { beforeAll } from 'vitest'

/*
 * Every test file of the unit and db projects (vitest.config.ts): passwords are hashed at N=2^12 instead of 2^17, so
 * the hundreds of sign-ins in the tests take milliseconds instead of half a second and 128 MiB each. Hashes keep their
 * own N, and `crypto.test.ts` checks the production cost. Never used outside the tests.
 *
 * Imported in a hook, after the test file's own imports: a file that replaces `node:crypto` (`vi.mock`) must load
 * crypto.ts itself, with its replacement.
 */
beforeAll(async () => {
  const { setPasswordHashCostForTests } = await import('../shade/features/team/server/crypto.ts')
  setPasswordHashCostForTests(2 ** 12)
})
