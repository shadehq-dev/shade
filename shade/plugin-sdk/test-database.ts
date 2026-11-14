// A plugin's Postgres tests on SHADE's test server (`@shadestack/plugin-sdk/test-database`), in its vitest.config.ts:
//
//   import { testDatabase } from '@shadestack/plugin-sdk/test-database'
//   export default defineConfig({ test: { include: ['**/*.test.ts'], ...testDatabase() } })
//
// The server is SHADE_TEST_DATABASE_URL (environment, or SHADE's .env), else SHADE's `postgres-test` container
// (docker-compose.yml), which is started before the tests. Only throwaway databases are made there. The checkout's
// test slot goes with it (scripts/test-slot.mjs), so the tests make and replace only their own slot's migrated template
// (kernel/db/testing.ts), never one another checkout is copying from.
import { fileURLToPath } from 'node:url'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { testSlot } from '../../scripts/test-slot.mjs'
import { testWorkers } from '../../scripts/test-workers.mjs'

export function testDatabase(): { globalSetup: string[], env: Record<string, string> } {
  return {
    globalSetup: [fileURLToPath(new URL('../../scripts/test-database-setup.ts', import.meta.url))],
    env: { SHADE_TEST_DATABASE_URL: testDatabaseUrl(), SHADE_TEST_SLOT: String(testSlot()) }
  }
}

/**
 * The vitest settings every plugin's service tests share, in its vitest.config.ts:
 *
 *   import { pluginTestConfig } from '@shadestack/plugin-sdk/test-database'
 *   import { defineConfig } from 'vitest/config'
 *   export default defineConfig(pluginTestConfig())
 *
 * The tests are `test/**\/*.test.ts` and run on {@link testDatabase}'s server. The module cache is the plugin's own:
 * Vitest's default sits at the workspace root, shared with the site and the other plugins, and every run clears it when
 * the lockfile changes, so runs in parallel removed it under each other. Test files run on about half the
 * cores at once, so Docker and a second session keep room; SHADE_TEST_WORKERS sets how many (scripts/test-workers.mjs).
 */
export function pluginTestConfig() {
  return {
    test: {
      fsModuleCachePath: 'node_modules/.vitest-cache',
      include: ['test/**/*.test.ts'],
      exclude: ['node_modules/**', 'dist/**'],
      hookTimeout: 30_000,
      testTimeout: 30_000,
      maxWorkers: testWorkers(),
      ...testDatabase()
    }
  }
}
