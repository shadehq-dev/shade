import { createTeamAuth, createAccountAuth } from '@shadestack/core/services'
import type { AccountMail } from '@shadestack/core/testing'
import type { TestDatabase } from '@shadestack/core/db/testing'
import type { LoadedModules } from '@shadestack/core/installed'
import { createApp } from '../../src/bootstrap/app.ts'
import type { Runtime } from '../../src/bootstrap/runtime.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import { testRuntime } from './runtime.ts'

/*
 * The real app on the test database, as the API's tests that go through its routes make it. For tests only.
 */

export interface TestAppOptions {
  /** On top of the test environment ({@link testRuntime}). */
  env?: Record<string, string>
  /** The instance's Redis ports; without, the runtime's own (never reached). */
  redis?: RedisPorts
  /** The Site URL; `https://www.example.test` without. */
  site?: string
  /** The loaded modules, or `'none'`; without, the runtime's own. */
  plugins?: LoadedModules | 'none'
  /** The origins of the frontends and the admin's frames, when the test needs them to be none. */
  frontendOrigins?: string[]
  adminFrames?: string[]
  /** User sign-in on the test database (the runtime's own is made on its configured one); `sendMail` takes the accounts' emails. */
  accountAuth?: { sendMail?: (mail: AccountMail) => unknown } | true
  /** The team's sign-in on the test database, at this address. */
  teamAuth?: string
  /** Anything else to put on the runtime (a reporter of errors). */
  runtime?: Record<string, unknown>
}

/** The runtime of the real app on the test database, with what `options` set up. */
export function testRuntimeOn(db: TestDatabase['db'], options: TestAppOptions = {}): Runtime {
  const runtime = testRuntime(options.env, options.redis ? { redis: options.redis } : {})
  const site = options.site ?? 'https://www.example.test'
  Object.assign(runtime, { db, siteOrigin: async () => site })
  if (options.plugins === 'none') Object.assign(runtime, { plugins: async () => ({ plugins: [], routes: new Map(), schedules: [] }) })
  else if (options.plugins) Object.assign(runtime, { plugins: async () => options.plugins })
  if (options.frontendOrigins) Object.assign(runtime, { frontendOrigins: async () => options.frontendOrigins })
  if (options.adminFrames) Object.assign(runtime, { adminFrames: async () => options.adminFrames })
  if (options.accountAuth) {
    const sendMail = options.accountAuth === true ? undefined : options.accountAuth.sendMail
    const accountAuth = createAccountAuth({ db, secret: 'x'.repeat(32), baseURL: runtime.config.accountUrl, siteOrigin: async () => site, sendMail: async mail => void await sendMail?.(mail) })
    Object.defineProperty(runtime, 'accountAuth', { value: accountAuth })
  }
  if (options.teamAuth) Object.defineProperty(runtime, 'auth', { value: createTeamAuth({ db, secret: 'x'.repeat(32), baseURL: options.teamAuth }) })
  Object.assign(runtime, options.runtime)
  return runtime
}

/** The real app on the test database. */
export function testApp(db: TestDatabase['db'], options: TestAppOptions = {}) {
  return createApp(testRuntimeOn(db, options))
}
