// How many test files Vitest runs at once (`maxWorkers`): SHADE's own tests (vitest.config.ts) and the plugins'
// (`pluginTestConfig`, plugin-sdk/test-database.ts). About half the machine's cores by default, so Docker (the test
// Postgres and Redis) and a second session on the same machine keep room; SHADE_TEST_WORKERS sets it instead.
import { availableParallelism } from 'node:os'

/** SHADE_TEST_WORKERS when it is set, else half of `cores` (at least one). */
export function testWorkers(env = process.env, cores = availableParallelism()) {
  const set = env.SHADE_TEST_WORKERS
  if (set === undefined || set === '') return Math.max(1, Math.floor(cores / 2))
  const workers = Number(set)
  if (!Number.isInteger(workers) || workers < 1) throw new Error(`SHADE_TEST_WORKERS must be a whole number from 1, not "${set}"`)
  return workers
}
