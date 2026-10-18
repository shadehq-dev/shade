import { createEditorAuth, createUser, SYSTEM_ACTOR_ID } from '@shadecms/shade/core'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadecms/shade/db/testing'
import * as tables from '@shadecms/shade/tables'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../bootstrap/app'
import { createRuntime } from '../../bootstrap/runtime'
import { loadConfig } from '../../config'
import { baseContext } from '../context'

/** node:crypto, with scrypt failing the way Node does when the memory for a hash cannot be allocated, when asked. */
const scryptControl = vi.hoisted(() => ({ failing: false }))
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  const scrypt = ((...args: Parameters<typeof actual.scrypt>) => {
    const callback = args.at(-1) as (error: Error | null, key: Buffer) => void
    if (scryptControl.failing) setImmediate(() => callback(new Error('Deriving bits failed'), Buffer.alloc(0)))
    else (actual.scrypt as (...rest: unknown[]) => void)(...args)
  }) as typeof actual.scrypt
  return { ...actual, scrypt, default: { ...actual, scrypt } }
})

const PASSWORD = 'a long enough password'

describe.skipIf(!TEST_DATABASE_URL)('signing in when the password cannot be checked', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(async () => {
    scryptControl.failing = false
    vi.restoreAllMocks()
    await test.drop()
  })

  /** The real app with Better Auth on the test database, and an editor with a password. */
  async function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32) }))
    const auth = createEditorAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000' })
    Object.assign(runtime, { db: test.db, plugins: async () => ({ plugins: [], routes: new Map(), hooks: { run: async () => {} }, jobs: [] }) })
    Object.defineProperty(runtime, 'auth', { value: auth })
    await createUser({ ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' } }, { email: 'ann@example.com', name: 'Ann', role: 'editor', password: PASSWORD })
    return createApp(runtime)
  }
  const login = (api: Awaited<ReturnType<typeof app>>, password: string) => api.request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'ann@example.com', password }),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' }
  })
  const failedSignIns = () => test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'users.login-failed'))

  it('answers a server error recorded in the error log, not "wrong password"', async () => {
    const api = await app()
    scryptControl.failing = true
    const res = await login(api, PASSWORD)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error' } })
    await vi.waitFor(async () => expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'api', message: 'Deriving bits failed', method: 'POST', path: '/api/auth/login' }]))
    expect(await failedSignIns()).toEqual([])

    // Once hashing works again the right password signs in, and a wrong one is still a wrong password.
    scryptControl.failing = false
    expect((await login(api, PASSWORD)).status).toBe(200)
    const wrong = await login(api, 'not the password at all')
    expect(wrong.status).toBe(401)
    expect(await failedSignIns()).toHaveLength(1)
  })
})
