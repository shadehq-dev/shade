import { createHash } from 'node:crypto'
import { createTeamMember } from '@shadestack/core/services'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { createApp } from '../../../src/bootstrap/app.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { testApp } from '../../testing/app.ts'
import { signInTeam, systemContext, TEST_PASSWORD as PASSWORD } from '../../testing/auth.ts'
import { cookieOf, JSON_HEADERS as json } from '../../testing/http.ts'
import { totp } from '../../../../../shade/test/testing/team-auth.ts'

/*
 * Exporting the audit log through the admin's API (`/api/instance/data/audit/…`, decision 0019 point 12): session only, admins only, signing in again first;
 * the answer is the file to save, with its exact size, its SHA-256 and its entry count in headers.
 */
describe('the audit log export routes', () => {
  const ADMIN = 'https://admin.example.test'
  const TODAY = new Date().toISOString().slice(0, 10)
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let address = 0
  let totpURI = ''
  let step = 0
  const cookies: Record<string, string> = {}

  const request = (path: string, init: { method?: string, headers?: Record<string, string>, body?: string } = {}) =>
    api.request(path, { ...init, headers: { 'origin': ADMIN, 'x-forwarded-for': `2001:db8:${(++address).toString(16)}::1`, ...init.headers } })
  const code = () => totp(totpURI, Date.now() + 30_000 * (step++ % 2))

  beforeAll(async () => {
    test = await createTestDatabase()
    api = testApp(test.db, { env: { SHADE_API_URL: ADMIN }, redis: memoryRedis(), plugins: 'none', frontendOrigins: [], adminFrames: [], teamAuth: ADMIN })
    const system = systemContext(test.db)
    await createTeamMember(system, { email: 'admin@example.test', name: 'Anna Admin', role: 'admin', password: PASSWORD })
    await createTeamMember(system, { email: 'editor@example.test', name: 'Eddie Editor', role: 'editor', password: PASSWORD })
    cookies.editor = await signInTeam(request, 'editor@example.test')
    // Anna sets up two-factor, then signs in with it.
    const first = await signInTeam(request, 'admin@example.test')
    const setup = await (await request('/api/account/two-factor/start', { method: 'POST', headers: { ...json, cookie: first }, body: JSON.stringify({ password: PASSWORD }) })).json() as { totpURI: string }
    totpURI = setup.totpURI
    const confirmed = await request('/api/account/two-factor/confirm', { method: 'POST', headers: { ...json, cookie: first }, body: JSON.stringify({ code: code() }) })
    expect(confirmed.status).toBe(200)
    cookies.admin = cookieOf(confirmed) || first
    // Email set up (to a host that does not exist): every admin is emailed about it, so it is refused without.
    const email = await request('/api/email/settings', { method: 'PUT', headers: { ...json, cookie: cookies.admin }, body: JSON.stringify({ driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } }) })
    expect(email.status).toBe(200)
  })
  afterAll(async () => {
    await test?.drop()
  })

  it('confirms and answers with the file to save, its size, hash and count', async () => {
    const factors = await request('/api/instance/data/audit/factors', { headers: { cookie: cookies.admin! } })
    expect(factors.status).toBe(200)
    expect(await factors.json()).toEqual({ twoFactor: true, passkey: false, email: true, perDay: 10, earliest: TODAY })

    const confirm = await request('/api/instance/data/audit/confirm', { method: 'POST', headers: { ...json, cookie: cookies.admin! }, body: JSON.stringify({ password: PASSWORD, code: code(), options: { format: 'ndjson', query: { from: TODAY, to: TODAY } } }) })
    expect(confirm.status).toBe(200)
    const { ticket } = await confirm.json() as { ticket: string }

    // A form post, as the dialog sends it: the browser saves the file as it streams.
    const answer = await request('/api/instance/data/audit', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cookie': cookies.admin! }, body: new URLSearchParams({ ticket }).toString() })
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toBe('application/x-ndjson; charset=utf-8')
    expect(answer.headers.get('content-disposition')).toContain(`filename="audit-log-${TODAY}-to-${TODAY}.ndjson"`)
    expect(answer.headers.get('cache-control')).toBe('no-store')
    const file = Buffer.from(await answer.arrayBuffer())
    expect(file.length).toBe(Number(answer.headers.get('content-length')))
    expect(createHash('sha256').update(file).digest('hex')).toBe(answer.headers.get('x-shade-sha256'))
    const lines = file.toString('utf8').trimEnd().split('\n')
    expect(lines).toHaveLength(Number(answer.headers.get('x-shade-entries')))

    // What the dialog shows meanwhile: the same count and hash.
    const result = await request('/api/instance/data/audit/result', { method: 'POST', headers: { ...json, cookie: cookies.admin! }, body: JSON.stringify({ ticket }) })
    expect(await result.json()).toEqual({ filename: `audit-log-${TODAY}-to-${TODAY}.ndjson`, entries: lines.length, bytes: file.length, sha256: answer.headers.get('x-shade-sha256') })

    // The ticket is used up.
    const again = await request('/api/instance/data/audit', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cookie': cookies.admin! }, body: new URLSearchParams({ ticket }).toString() })
    expect(again.status).toBe(403)
  })

  it('refuses editors, tokens and other sites', async () => {
    expect((await request('/api/instance/data/audit/factors', { headers: { cookie: cookies.editor! } })).status).toBe(403)
    expect((await request('/api/instance/data/audit/factors', { headers: { authorization: 'Bearer shade_nothing' } })).status).toBe(401)
    const elsewhere = await request('/api/instance/data/audit', { method: 'POST', headers: { ...json, origin: 'https://evil.example', cookie: cookies.admin! }, body: JSON.stringify({ ticket: 'x' }) })
    expect(elsewhere.status).toBe(403)
  })
})
