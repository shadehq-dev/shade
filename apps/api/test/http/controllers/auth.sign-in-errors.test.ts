import { createTeamAuth, createTeamMember, createUserAuth, DEFAULT_PASSWORD_HASH_CONCURRENCY, hashPassword, limitPasswordHashing, PASSWORD_HASH_LINE, passwordHashing, SYSTEM_ACTOR_ID } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/tables'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../../src/bootstrap/app'
import { createRuntime } from '../../../src/bootstrap/runtime'
import type { RedisPorts } from '../../../src/redis/driver'
import { memoryRedis } from '../../testing/redis'
import { loadConfig } from '../../../src/config'
import { baseContext } from '../../../src/http/context'
import { resetUnavailableReports } from '../../../src/http/errors'

/**
 * node:crypto, with scrypt failing the way Node does when the memory for a hash cannot be allocated (`failing`), or
 * every hash held until the test lets it go (`held`), when asked.
 */
const scryptControl = vi.hoisted(() => ({ failing: false, held: false, waiting: [] as (() => void)[] }))
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  const scrypt = ((...args: Parameters<typeof actual.scrypt>) => {
    const callback = args.at(-1) as (error: Error | null, key: Buffer) => void
    const run = () => {
      if (scryptControl.failing) setImmediate(() => callback(new Error('Deriving bits failed'), Buffer.alloc(0)))
      else (actual.scrypt as (...rest: unknown[]) => void)(...args)
    }
    if (scryptControl.held) scryptControl.waiting.push(run)
    else run()
  }) as typeof actual.scrypt
  return { ...actual, scrypt, default: { ...actual, scrypt } }
})

/** Lets every held hash go, and those that start after them. */
function releaseHashes() {
  scryptControl.held = false
  for (const run of scryptControl.waiting.splice(0)) run()
}

const PASSWORD = 'a long enough password'
const SITE = 'https://www.example.test'

describe.skipIf(!TEST_DATABASE_URL)('signing in when the password cannot be checked', () => {
  let test: TestDatabase
  let redis: RedisPorts
  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each database.
    redis = memoryRedis()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    resetUnavailableReports()
  })
  afterEach(async () => {
    scryptControl.failing = false
    releaseHashes()
    limitPasswordHashing(DEFAULT_PASSWORD_HASH_CONCURRENCY)
    vi.restoreAllMocks()
    await test.drop()
  })

  /** The real app with Better Auth on the test database, and an editor with a password. */
  async function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }), { redis })
    const auth = createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000' })
    Object.assign(runtime, { db: test.db, plugins: async () => ({ plugins: [], routes: new Map(), hooks: { run: async () => {} }, schedules: [] }) })
    Object.defineProperty(runtime, 'auth', { value: auth })
    const userAuth = createUserAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000', siteOrigin: async () => SITE, sendMail: async () => {} })
    Object.defineProperty(runtime, 'userAuth', { value: userAuth })
    await createTeamMember({ ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' } }, { email: 'ann@example.com', name: 'Ann', role: 'editor', password: PASSWORD })
    return createApp(runtime)
  }
  const login = (api: Awaited<ReturnType<typeof app>>, password: string) => api.request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'ann@example.com', password }),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' }
  })
  /** A user with a confirmed address and PASSWORD, and user accounts on. */
  async function visitor() {
    await test.db.insert(tables.capabilitySettings).values({ name: 'user-accounts', settings: { enabled: true } })
    const [row] = await test.db.insert(tables.users).values({ email: 'vera@example.com', name: 'Vera', emailVerified: true }).returning()
    await test.db.insert(tables.userAccounts).values({ accountId: row!.id, providerId: 'credential', userId: row!.id, password: await hashPassword(PASSWORD) })
  }
  // Each from an address of its own: the visitor sign-in budget is per IP.
  const userLogin = (api: Awaited<ReturnType<typeof app>>, password: string, ip = '203.0.113.9') => api.request('/api/v1/user/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify({ email: 'vera@example.com', password }),
    headers: { 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': ip }
  })
  const failedSignIns = () => test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'team.login-failed'))

  it('answers a server error recorded in the error log, not "wrong password"', async () => {
    const api = await app()
    scryptControl.failing = true
    const res = await login(api, PASSWORD)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error', key: 'common.errors.internal' } })
    await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'api', message: 'Deriving bits failed', method: 'POST', path: '/api/auth/login' }]))
    expect(await failedSignIns()).toEqual([])

    // Once hashing works again the right password signs in, and a wrong one is still a wrong password.
    scryptControl.failing = false
    expect((await login(api, PASSWORD)).status).toBe(200)
    const wrong = await login(api, 'not the password at all')
    expect(wrong.status).toBe(401)
    expect(await failedSignIns()).toHaveLength(1)
  })

  it('answers a visitor signing in a server error recorded in the error log too, not "wrong password"', async () => {
    const api = await app()
    await visitor()
    scryptControl.failing = true
    const res = await userLogin(api, PASSWORD)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error', key: 'common.errors.internal' } })
    await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'api', message: 'Deriving bits failed', method: 'POST', path: '/api/v1/user/auth/sign-in/email' }]))

    // Once hashing works again the right password signs in, and a wrong one is Better Auth's own refusal, not logged.
    scryptControl.failing = false
    expect((await userLogin(api, PASSWORD)).status).toBe(200)
    expect((await userLogin(api, 'not the password at all')).status).toBe(401)
    expect(await test.db.select().from(tables.errorLog)).toHaveLength(1)
  })

  it('answers 503 when the line of visitors is full, recorded in the error log, while an editor still gets in', async () => {
    const api = await app()
    await visitor()
    limitPasswordHashing(1)
    scryptControl.held = true
    // One hash running and a full line of visitors waiting behind it.
    const running = hashPassword('running', { line: 'users' })
    const line = Array.from({ length: PASSWORD_HASH_LINE.maxWaiting }, (_, i) => hashPassword(`visitor ${i}`, { line: 'users' }))

    const res = await userLogin(api, PASSWORD)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: { code: 'UNAVAILABLE', message: 'Too many passwords are being checked at once. Try again in a moment.', key: 'team.errors.passwordsBusy' } })
    await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'api', message: 'Too many passwords are being checked at once. Try again in a moment.', path: '/api/v1/user/auth/sign-in/email' }]))

    // The team's line is not full: an editor waits their turn (ahead of the users) and signs in.
    const editor = login(api, PASSWORD)
    await vi.waitFor(() => expect(passwordHashing()).toEqual({ running: 1, team: 1, users: PASSWORD_HASH_LINE.maxWaiting }))
    releaseHashes()
    expect((await editor).status).toBe(200)
    expect(await failedSignIns()).toEqual([])
    // The visitors behind the editor (failed quickly, not to wait for fifty real hashes).
    scryptControl.failing = true
    await Promise.allSettled([running, ...line])
  })

  it('records a burst of 503s once, and tells every caller when to try again', async () => {
    const api = await app()
    await visitor()
    limitPasswordHashing(1)
    scryptControl.held = true
    const running = hashPassword('running', { line: 'users' })
    const line = Array.from({ length: PASSWORD_HASH_LINE.maxWaiting }, (_, i) => hashPassword(`visitor ${i}`, { line: 'users' }))

    const answers = [await userLogin(api, PASSWORD), await userLogin(api, PASSWORD), await userLogin(api, PASSWORD)]
    expect(answers.map(res => res.status)).toEqual([503, 503, 503])
    expect(answers.map(res => res.headers.get('retry-after'))).toEqual(['5', '5', '5'])
    // One row in the error log for the burst, its count 1: the other two were not reported.
    await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ count: 1 }]))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ count: 1 }])

    scryptControl.failing = true
    releaseHashes()
    await Promise.allSettled([running, ...line])
  })
})
