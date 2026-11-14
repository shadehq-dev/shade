// The Redis the tests use (decision 0003: every instance has one, and so does every test API): SHADE_TEST_REDIS_URL
// when it is set (in the environment or SHADE's .env), else the `redis-test` container of docker-compose.yml (Valkey,
// like every instance's), started here when needed. That container keeps nothing on disk and is never the development Redis. Each test slot
// (scripts/test-slot.mjs) uses its own database of it (slot n: database n), so checkouts side by side never meet; a
// test that stores keys gives them a prefix of its own and removes them afterwards.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { testSlot } from './test-slot.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The test container's address (docker-compose.yml, service `redis-test`), without its database. */
export const TEST_REDIS_CONTAINER_URL = 'redis://:shade@localhost:6380'

/** The configured Redis, if any: SHADE_TEST_REDIS_URL in the environment, else in SHADE's .env. */
export function configuredTestRedisUrl(env = process.env, checkout = root) {
  if (env.SHADE_TEST_REDIS_URL) return env.SHADE_TEST_REDIS_URL
  const file = join(checkout, '.env')
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')).SHADE_TEST_REDIS_URL || undefined : undefined
}

/** The Redis to use: the configured one as it is, else the test container's database of this slot. */
export function testRedisUrl(slot = testSlot(), env = process.env, checkout = root) {
  return configuredTestRedisUrl(env, checkout) ?? `${TEST_REDIS_CONTAINER_URL}/${slot}`
}

/** Starts the test container unless another Redis is configured; waits until it answers. */
export function ensureTestRedis(env = process.env, checkout = root) {
  if (configuredTestRedisUrl(env, checkout)) return
  // The compose project `shade`, as the test database's (test-database.mjs): one container for every checkout.
  const started = spawnSync('docker', ['compose', '-p', 'shade', '-f', `${root}docker-compose.yml`, 'up', '-d', '--wait', '--no-recreate', 'redis-test'], { stdio: 'inherit' })
  if (started.status !== 0) {
    throw new Error('Could not start the test Redis (docker compose up redis-test). Start Docker, or set SHADE_TEST_REDIS_URL to a Redis the tests may use.')
  }
}
