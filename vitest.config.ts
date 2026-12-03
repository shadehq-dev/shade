import { globSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import { testDatabaseUrl } from './scripts/test-database.mjs'
import { testRedisUrl } from './scripts/test-redis.mjs'
import { testSlot } from './scripts/test-slot.mjs'
import { testWorkers } from './scripts/test-workers.mjs'

// Tests live in a `test/` folder per package root, mirroring the source path (engineering-principles.md): core's is
// `shade/test/` and the plugin SDK's `shade/plugin-sdk/test/`; the repository's own scripts' are `test/scripts/`.
const INCLUDE = ['shade/test/**/*.test.ts', 'shade/plugin-sdk/test/**/*.test.ts', 'apps/api/test/**/*.test.ts', 'apps/admin/test/**/*.test.ts', 'packages/*/test/**/*.test.ts', 'test/**/*.test.ts']
// `.data` holds what tests write, such as the plugin template texts.test.ts makes, whose own test is not one of SHADE's.
const EXCLUDE = ['**/node_modules/**', '**/.data/**']

/**
 * Test files that need Postgres (they make a test database) or the test Redis, and the rest. Decided by what a file
 * uses; a part of the route sweep (`accessSweep`, apps/api/test/sweep/access-sweep.ts) makes its database there.
 */
const files = INCLUDE.flatMap(pattern => globSync(pattern, { exclude: EXCLUDE })).map(file => file.replaceAll('\\', '/'))
const needsDatabase = (file: string) => /createTestDatabase|testInstance\(|TEST_DATABASE_URL|TEST_REDIS_URL|accessSweep\(/.test(readFileSync(file, 'utf8'))
const database = files.filter(needsDatabase)

/**
 * One package's tests only: its folder (`shade/plugin-sdk`, `.` for the repository's scripts) in SHADE_TEST_PACKAGE,
 * which its `test` script sets (scripts/test-package.mjs). Each project then takes only the files in its `test/`.
 */
const only = process.env.SHADE_TEST_PACKAGE
const tests = only === undefined ? '' : only === '.' ? 'test/' : `${only}/test/`

/*
 * Two projects, both run by `pnpm test`:
 * - `unit`: no database, seconds (`pnpm test:unit`);
 * - `db`: Postgres integration tests (`pnpm test:db`), on the test container or SHADE_TEST_DATABASE_URL, and the Redis
 *   driver's, on the test Redis or SHADE_TEST_REDIS_URL.
 * The frontend kit's tests are shade-frontend's (decision 0016 point 12.6).
 * One file or a name: `pnpm test <path or part of it>`, `pnpm test -t "<test name>"`. Only what changed since main:
 * `pnpm test:changed`. One package: `pnpm --filter <name> test`; the packages a branch changed and those that depend on
 * them: `pnpm test:affected` (scripts/test-affected.mjs).
 */
export default defineConfig({
  test: {
    // About half the cores, so Docker and a second session keep room; SHADE_TEST_WORKERS sets it (scripts/test-workers.mjs).
    maxWorkers: testWorkers(),
    // `pnpm coverage`: what the tests run of core, the plugin SDK, the API and svg, reported in coverage/
    // (a summary in the terminal, the details in coverage/index.html). Reported, not enforced: no thresholds. The admin's
    // screens are left out: the browser tests cover them.
    coverage: {
      provider: 'v8',
      include: ['shade/**/*.ts', 'apps/api/src/**/*.ts', 'packages/*/src/**/*.ts'],
      exclude: ['**/test/**', '**/node_modules/**', '**/*.d.ts', '**/*.config.ts', '**/admin/**'],
      reporter: ['text-summary', 'html', 'json-summary'],
      reportsDirectory: 'coverage'
    },
    projects: [{
      test: {
        name: 'unit',
        environment: 'node',
        // Cheaper password hashes, for the tests only (scripts/test-setup.ts).
        setupFiles: ['scripts/test-setup.ts'],
        include: only === undefined ? INCLUDE : [`${tests}**/*.test.ts`, `${tests}**/*.test.tsx`],
        exclude: [...EXCLUDE, ...database]
      }
    }, {
      test: {
        name: 'db',
        environment: 'node',
        setupFiles: ['scripts/test-setup.ts', 'scripts/test-setup-database.ts'],
        // A test database is a copy of a migrated template (kernel/db/testing.ts); under load that can still take
        // longer than the default 10 seconds.
        hookTimeout: 30_000,
        // Password hashing and many databases at once make some tests take seconds, well past the default 5.
        testTimeout: 30_000,
        include: database.filter(file => file.startsWith(tests)),
        // Their server: SHADE_TEST_DATABASE_URL (environment or .env), else the `postgres-test` container, started
        // first (scripts/test-database.mjs); and their Redis: SHADE_TEST_REDIS_URL, else the `redis-test` container's
        // database of this slot (scripts/test-redis.mjs).
        globalSetup: ['scripts/test-database-setup.ts', 'scripts/test-redis-setup.ts'],
        env: { SHADE_TEST_DATABASE_URL: testDatabaseUrl(), SHADE_TEST_REDIS_URL: testRedisUrl(), SHADE_TEST_SLOT: String(testSlot()) }
      }
    }]
  }
})
