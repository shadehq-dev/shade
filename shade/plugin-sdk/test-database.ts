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

export function testDatabase(): { globalSetup: string[], env: Record<string, string> } {
  return {
    globalSetup: [fileURLToPath(new URL('../../scripts/test-database-setup.ts', import.meta.url))],
    env: { SHADE_TEST_DATABASE_URL: testDatabaseUrl(), SHADE_TEST_SLOT: String(testSlot()) }
  }
}
