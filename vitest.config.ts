import { existsSync, globSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vitest/config'

/** The Postgres server tests may make databases on: SHADE_TEST_DATABASE_URL, else the one in .env (only that one). */
const testDatabaseUrl = process.env.SHADE_TEST_DATABASE_URL
  ?? (existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')).SHADE_TEST_DATABASE_URL : undefined)

const INCLUDE = ['shade/**/*.test.ts', 'apps/api/src/**/*.test.ts', 'apps/admin/scripts/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'packages/*/src/**/*.test.tsx', 'scripts/**/*.test.ts']
// The SvelteKit package's tests need Svelte's compiler: their own project below.
const EXCLUDE = ['packages/sveltekit/**', '**/node_modules/**']

/** Test files that need Postgres (they make a test database), and the rest. Decided by what a file uses. */
const files = INCLUDE.flatMap(pattern => globSync(pattern, { exclude: EXCLUDE })).map(file => file.replaceAll('\\', '/'))
const needsDatabase = (file: string) => /createTestDatabase|TEST_DATABASE_URL/.test(readFileSync(file, 'utf8'))
const database = files.filter(needsDatabase)

/*
 * Three projects, all run by `pnpm test`:
 * - `unit`: no database, seconds (`pnpm test:unit`);
 * - `db`: Postgres integration tests, with SHADE_TEST_DATABASE_URL (`pnpm test:db`); skipped without it;
 * - `sveltekit`: the SvelteKit package.
 * One file or a name: `pnpm test <path or part of it>`, `pnpm test -t "<test name>"`. Only what changed since main:
 * `pnpm test:changed`.
 */
export default defineConfig({
  test: {
    projects: [{
      test: {
        name: 'unit',
        environment: 'node',
        include: INCLUDE,
        exclude: [...EXCLUDE, ...database]
      }
    }, {
      test: {
        name: 'db',
        environment: 'node',
        // A test database is a copy of a migrated template (platform/db/testing.ts); under load that can still take
        // longer than the default 10 seconds.
        hookTimeout: 30_000,
        include: database,
        ...(testDatabaseUrl ? { env: { SHADE_TEST_DATABASE_URL: testDatabaseUrl } } : {})
      }
    }, 'packages/sveltekit/vitest.config.ts']
  }
})
