// The Postgres server tests make their throwaway databases on (`shade_test_*`, `<db>_e2e`, `<db>_site`):
// SHADE_TEST_DATABASE_URL when it is set (in the environment or SHADE's .env), else the `postgres-test` container of
// docker-compose.yml, started here when needed. That container keeps its data in memory and is never the development
// database, so tests cannot touch what you work on.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The test container's address (docker-compose.yml, service `postgres-test`). */
export const TEST_CONTAINER_URL = 'postgres://shade:shade@localhost:5433/shade'

/** The configured server, if any: SHADE_TEST_DATABASE_URL in the environment, else in SHADE's .env. */
export function configuredTestDatabaseUrl(env = process.env, checkout = root) {
  if (env.SHADE_TEST_DATABASE_URL) return env.SHADE_TEST_DATABASE_URL
  const file = join(checkout, '.env')
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')).SHADE_TEST_DATABASE_URL || undefined : undefined
}

/** The server to use: the configured one, else the test container's address. */
export function testDatabaseUrl(env = process.env, checkout = root) {
  return configuredTestDatabaseUrl(env, checkout) ?? TEST_CONTAINER_URL
}

/** Starts the test container unless another server is configured; waits until it accepts connections. */
export function ensureTestDatabase(env = process.env, checkout = root) {
  if (configuredTestDatabaseUrl(env, checkout)) return
  // Always the compose project `shade`: a worktree's folder has another name, and would otherwise start a second
  // container on the same port instead of using the one that runs. `--no-recreate`: a checkout whose compose file
  // differs never replaces the running container, which holds every other checkout's test databases.
  const started = spawnSync('docker', ['compose', '-p', 'shade', '-f', `${root}docker-compose.yml`, 'up', '-d', '--wait', '--no-recreate', 'postgres-test'], { stdio: 'inherit' })
  if (started.status !== 0) {
    throw new Error('Could not start the test database (docker compose up postgres-test). Start Docker, or set SHADE_TEST_DATABASE_URL to a Postgres server whose user may create databases.')
  }
}
