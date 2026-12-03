import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { issueOwnerSetupCode, log } from '@shadestack/core/services'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OWNER_LINK_REPEAT_MS, printOwnerSetupCode } from '../../../src/bootstrap/start.ts'
import { captureLog } from '../../testing/log.ts'
import { inMemoryOtel } from '../../testing/otel.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { testApp, testRuntimeOn } from '../../testing/app.ts'
import { TEST_PASSWORD as PASSWORD } from '../../testing/auth.ts'
import { postJson } from '../../testing/http.ts'

/*
 * The owner's account on a fresh instance's first visit (decision 0009 point 2), through the API: only on the admin's
 * own address and the admin's container role, only until the first team member exists, and the code from the startup
 * log seen nowhere else.
 */

const ADMIN = 'https://admin.example.test'
const API = 'https://api.example.test'
const ENV = { SHADE_API_URL: API, SHADE_ADMIN_URL: ADMIN }
const owner = (code: string) => ({ code, email: 'owner@example.org', name: 'Olga', password: PASSWORD })

describe('the owner\'s account through the API', () => {
  let test: TestDatabase
  let redis: ReturnType<typeof memoryRedis>
  beforeEach(async () => {
    test = await createTestDatabase()
    redis = memoryRedis()
  })
  afterEach(async () => {
    await test.drop()
  })

  const app = (env: Record<string, string> = {}) => testApp(test.db, { env: { ...ENV, ...env }, redis, plugins: 'none', teamAuth: ADMIN })
  const issue = async () => (await issueOwnerSetupCode({ db: test.db, cache: redis.ports.cache }))!

  it('is open on the admin\'s address until the owner is made, who is then signed in; afterwards the route is gone', async () => {
    const api = app()
    expect((await api.request(`${ADMIN}/api/auth/owner-setup`)).status).toBe(200)
    const made = await postJson(api, `${ADMIN}/api/auth/owner-setup`, owner(await issue()), { origin: ADMIN })
    expect(made.status).toBe(200)
    expect(await made.json()).toMatchObject({ twoFactorRequired: false, teamMember: { email: 'owner@example.org', role: 'admin' } })
    expect(made.headers.getSetCookie().join(';')).toContain('session')
    expect((await api.request(`${ADMIN}/api/auth/owner-setup`)).status).toBe(404)
    expect((await postJson(api, `${ADMIN}/api/auth/owner-setup`, owner('AAAA-BBBB-CCCC'), { origin: ADMIN })).status).toBe(404)
  })

  it('refuses a wrong code with 401, and is limited per address like signing in', async () => {
    const api = app()
    await issue()
    const wrong = await postJson(api, `${ADMIN}/api/auth/owner-setup`, owner('AAAA-BBBB-CCCC'), { origin: ADMIN })
    expect(wrong.status).toBe(401)
    let status = 0
    for (let tries = 0; tries < 12 && status !== 429; tries++) status = (await postJson(api, `${ADMIN}/api/auth/owner-setup`, owner('AAAA-BBBB-CCCC'), { origin: ADMIN })).status
    expect(status).toBe(429)
  })

  it('answers 404 at the API\'s address, on the public container role, and refuses another site\'s form', async () => {
    const code = await issue()
    expect((await app().request(`${API}/api/auth/owner-setup`)).status).toBe(404)
    expect((await postJson(app(), `${API}/api/auth/owner-setup`, owner(code))).status).toBe(404)
    const publicRole = app({ SHADE_API_ROLE: 'public' })
    expect((await publicRole.request(`${ADMIN}/api/auth/owner-setup`)).status).toBe(404)
    expect((await postJson(publicRole, `${ADMIN}/api/auth/owner-setup`, owner(code), { origin: ADMIN })).status).toBe(404)
    expect((await postJson(app(), `${ADMIN}/api/auth/owner-setup`, owner(code), { origin: 'https://evil.example.test' })).status).toBe(403)
    expect((await test.db.$client`select count(*)::int as n from team_members`)[0]!.n).toBe(0)
  })

  it('takes a spoofed Host past the address filter, where the code is still the guard', async () => {
    await issue()
    // The host check reads what the client sent: naming the admin's host from anywhere gets past it.
    const spoofed = { origin: ADMIN, host: new URL(ADMIN).host }
    expect((await app().request(`${ADMIN}/api/auth/owner-setup`, { headers: { host: new URL(ADMIN).host } })).status).toBe(200)
    expect((await postJson(app(), `${ADMIN}/api/auth/owner-setup`, owner('AAAA-BBBB-CCCC'), spoofed)).status).toBe(401)
    expect((await postJson(app(), `${ADMIN}/api/auth/owner-setup`, { ...owner('AAAA-BBBB-CCCC'), code: '' }, spoofed)).status).toBe(422)
    expect((await test.db.$client`select count(*)::int as n from team_members`)[0]!.n).toBe(0)
  })

  it('prints the code once in the startup log, never over OTLP, in an answer or in another log line', async () => {
    const otel = inMemoryOtel()
    const captured = captureLog()
    try {
      const runtime = testRuntimeOn(test.db, { env: ENV, redis, plugins: 'none', teamAuth: ADMIN })
      await printOwnerSetupCode(runtime)
      const printed = captured.lines.filter(line => String(line.msg).includes('create the owner account'))
      expect(printed).toHaveLength(1)
      expect(printed[0]!.msg).toContain(`${ADMIN}/create-owner`)
      const code = /([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(String(printed[0]!.msg))![1]!
      const api = app()
      const answers = [
        await (await postJson(api, `${ADMIN}/api/auth/owner-setup`, owner(code.replace(/.$/, c => (c === '0' ? '1' : '0'))), { origin: ADMIN })).text(),
        await (await postJson(api, `${ADMIN}/api/auth/owner-setup`, owner(code), { origin: ADMIN })).text()
      ]
      // The exporter is live: an ordinary line does leave over OTLP.
      log.info('an ordinary line')
      await otel.flush()
      expect(otel.everything()).toContain('an ordinary line')
      const plain = code.replaceAll('-', '')
      for (const text of [...answers, otel.everything(), JSON.stringify(captured.lines.filter(line => line !== printed[0]))]) {
        expect(text).not.toContain(code)
        expect(text).not.toContain(plain)
      }
      // The owner exists now: a restart prints nothing.
      await printOwnerSetupCode(runtime)
      expect(captured.lines.filter(line => String(line.msg).includes('create the owner account'))).toHaveLength(1)
    } finally {
      captured.restore()
      await otel.stop()
    }
  })

  it('prints the code as a block of its own, again every few minutes while there is no owner, and stops once there is one', async () => {
    const captured = captureLog()
    let stop = () => {}
    try {
      const runtime = testRuntimeOn(test.db, { env: ENV, redis, plugins: 'none', teamAuth: ADMIN })
      stop = await printOwnerSetupCode(runtime, 20)
      const shown = () => captured.lines.filter(line => String(line.msg).includes('create the owner account'))
      // Its own block: blank lines around, a marker line on each side of the text.
      const first = captured.lines.map(line => line.msg)
      expect(first.slice(0, 6)).toEqual(['', expect.stringContaining('SHADE: CREATE THE OWNER ACCOUNT'), expect.stringContaining('create the owner account: '), expect.stringContaining('repeats every'), expect.stringContaining('SHADE: CREATE THE OWNER ACCOUNT'), ''])
      await vi.waitFor(() => expect(shown().length).toBeGreaterThanOrEqual(3))
      // The same code while it works.
      expect(new Set(shown().map(line => /([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(String(line.msg))![1])).size).toBe(1)
      // The owner is made: the next round finds that out and stops for good.
      await test.owner.$client`insert into team_members (email, name, role) values ('owner@example.org', 'Olga', 'admin')`
      await new Promise(resolve => setTimeout(resolve, 80))
      const after = shown().length
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(shown().length).toBe(after)
    } finally {
      stop()
      captured.restore()
    }
  })

  it('prints a new code, with its own expiry time, before the first one ends, and stops when the container stops', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: new Date('2026-12-02T10:00:00Z') })
    const captured = captureLog()
    let stop = () => {}
    try {
      const runtime = testRuntimeOn(test.db, { env: ENV, redis, plugins: 'none', teamAuth: ADMIN })
      stop = await printOwnerSetupCode(runtime)
      const codes = () => captured.lines.filter(line => String(line.msg).includes('create the owner account')).map(line => /([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(String(line.msg))![1])
      const notes = () => captured.lines.map(line => String(line.msg)).filter(msg => msg.startsWith('The code works once'))
      expect(notes()[0]).toContain('until 11:00 UTC')
      // One round at a time: each reads the database, which answers in real time.
      const rounds = async (count: number) => {
        for (let round = 0; round < count; round++) {
          await vi.advanceTimersByTimeAsync(OWNER_LINK_REPEAT_MS)
          await new Promise(resolve => setTimeout(resolve, 40))
        }
      }
      // Half an hour in: the same code, printed again.
      await rounds(6)
      expect(new Set(codes()).size).toBe(1)
      expect(codes()).toHaveLength(7)
      // Near the end of the hour: a new code, with the hour counted from now.
      await rounds(5)
      expect(new Set(codes()).size).toBe(2)
      expect(notes().at(-1)).toContain('until 11:50 UTC')
      // Stopping the container ends the repeat.
      runtime.lifecycle.stopping = true
      await rounds(1)
      const printed = codes().length
      await rounds(3)
      expect(codes().length).toBe(printed)
    } finally {
      stop()
      vi.useRealTimers()
      captured.restore()
    }
  })
})
