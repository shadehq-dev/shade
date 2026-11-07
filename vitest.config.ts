import { globSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import { testDatabaseUrl } from './scripts/test-database.mjs'
import { testRedisUrl } from './scripts/test-redis.mjs'
import { testSlot } from './scripts/test-slot.mjs'

// Tests live in a `test/` folder per package root, mirroring the source path (engineering-principles.md): core's is
// `shade/test/` and the plugin SDK's `shade/plugin-sdk/test/`; the repository's own scripts' are `test/scripts/`.
const INCLUDE = ['shade/test/**/*.test.ts', 'shade/plugin-sdk/test/**/*.test.ts', 'apps/api/test/**/*.test.ts', 'apps/admin/test/**/*.test.ts', 'packages/*/test/**/*.test.ts', 'packages/*/test/**/*.test.tsx', 'test/**/*.test.ts']
// The SvelteKit package's tests need Svelte's compiler, the Astro components' tests Astro's: their own projects below.
// `.data` holds what tests write, such as the plugin template texts.test.ts makes, whose own test is not one of SHADE's.
const EXCLUDE = ['packages/sveltekit/**', 'packages/astro/test/blocks/**', 'packages/astro/test/tree/**', 'packages/astro/test/site/Image.test.ts', '**/node_modules/**', '**/.data/**']

/**
 * Test files that need Postgres (they make a test database) or the test Redis, and the rest. Decided by what a file
 * uses; a part of the route sweep (`accessSweep`, apps/api/test/sweep/access-sweep.ts) makes its database there.
 */
const files = INCLUDE.flatMap(pattern => globSync(pattern, { exclude: EXCLUDE })).map(file => file.replaceAll('\\', '/'))
const needsDatabase = (file: string) => /createTestDatabase|TEST_DATABASE_URL|TEST_REDIS_URL|accessSweep\(/.test(readFileSync(file, 'utf8'))
const database = files.filter(needsDatabase)

/*
 * Three projects, all run by `pnpm test`:
 * - `unit`: no database, seconds (`pnpm test:unit`);
 * - `db`: Postgres integration tests (`pnpm test:db`), on the test container or SHADE_TEST_DATABASE_URL, and the Redis
 *   driver's, on the test Redis or SHADE_TEST_REDIS_URL;
 * - `sveltekit`: the SvelteKit package;
 * - `astro`: the Astro package's components (the block parity test, the node tree's conformance suite, the site's `Image`).
 * One file or a name: `pnpm test <path or part of it>`, `pnpm test -t "<test name>"`. Only what changed since main:
 * `pnpm test:changed`.
 */
export default defineConfig({
  test: {
    projects: [{
      test: {
        name: 'unit',
        environment: 'node',
        // Cheaper password hashes, for the tests only (scripts/test-setup.ts).
        setupFiles: ['scripts/test-setup.ts'],
        include: INCLUDE,
        exclude: [...EXCLUDE, ...database]
      }
    }, {
      test: {
        name: 'db',
        environment: 'node',
        setupFiles: ['scripts/test-setup.ts'],
        // A test database is a copy of a migrated template (kernel/db/testing.ts); under load that can still take
        // longer than the default 10 seconds.
        hookTimeout: 30_000,
        // Password hashing and many databases at once make some tests take seconds, well past the default 5.
        testTimeout: 30_000,
        include: database,
        // Their server: SHADE_TEST_DATABASE_URL (environment or .env), else the `postgres-test` container, started
        // first (scripts/test-database.mjs); and their Redis: SHADE_TEST_REDIS_URL, else the `redis-test` container's
        // database of this slot (scripts/test-redis.mjs).
        globalSetup: ['scripts/test-database-setup.ts', 'scripts/test-redis-setup.ts'],
        env: { SHADE_TEST_DATABASE_URL: testDatabaseUrl(), SHADE_TEST_REDIS_URL: testRedisUrl(), SHADE_TEST_SLOT: String(testSlot()) }
      }
    }, 'packages/sveltekit/vitest.config.ts', 'packages/astro/vitest.config.ts']
  }
})
