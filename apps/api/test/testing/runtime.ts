import { loadConfig, type Config } from '../../src/config.ts'
import { createRuntime, type Runtime, type RuntimeOptions } from '../../src/bootstrap/runtime.ts'

/*
 * The API's runtime for tests: a config whose database and Redis are never reached (port 1; postgres.js connects lazily,
 * and tests that need the ports give the runtime `memoryRedis()`). For tests only.
 */

/** The environment every test runtime starts from. */
export const TEST_ENV: Record<string, string> = {
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test',
  APP_SECRET: 'x'.repeat(32),
  REDIS_URL: 'redis://:test@127.0.0.1:1'
}

/** The config of a test runtime, with `env` on top of {@link TEST_ENV}. */
export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ ...TEST_ENV, ...env })
}

/** A runtime on {@link testConfig}'s config; `options` are createRuntime's (the ports, the clock). */
export function testRuntime(env: Record<string, string> = {}, options: RuntimeOptions = {}): Runtime {
  return createRuntime(testConfig(env), options)
}

/** The container roles (SHADE_API_ROLE). */
export type TestRole = 'admin' | 'public' | 'worker' | 'all'

/** A runtime of the container `role`, with `env` on top. */
export function roleRuntime(role: TestRole, options: RuntimeOptions = {}, env: Record<string, string> = {}): Runtime {
  return testRuntime({ ...env, SHADE_API_ROLE: role }, options)
}
