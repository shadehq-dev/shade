import { randomBytes } from 'node:crypto'
import { createTeamMember, runBackup, type RestoreSource } from '@shadestack/core/services'
import { readTarHeader, TAR_BLOCK } from '@shadestack/core/installed'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { createApp } from '../../../src/bootstrap/app.ts'
import { memoryRedis } from '../../testing/redis.ts'
import { testApp } from '../../testing/app.ts'
import { signInTeam, systemContext, TEST_PASSWORD as PASSWORD } from '../../testing/auth.ts'
import { cookieOf, JSON_HEADERS as json } from '../../testing/http.ts'
import { chunks, fakeTarget, rowsDump, stampedMigrations } from '../../../../../shade/test/testing/backups.ts'
import { totp } from '../../../../../shade/test/testing/team-auth.ts'

/** The bucket the routes read: the test's fake one, or none (backups not set up). */
const bucket: { source: RestoreSource | null } = { source: null }
vi.mock('../../../src/bootstrap/backups.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/bootstrap/backups.ts')>()
  return { ...actual, restoreSourceFor: () => bucket.source }
})

/*
 * Taking a copy of the instance's data through the admin's API (decision 0007 point 10), with the backup: session only,
 * admins only, signing in again first; the copy is a form post answered with the file to save, its exact size given.
 */
describe('the routes that take a copy of the instance data', () => {
  const ADMIN = 'https://admin.example.test'
  let test: TestDatabase
  let api: ReturnType<typeof createApp>
  let address = 0
  let backupId = ''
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
    const setup = await (await request('/api/me/two-factor/start', { method: 'POST', headers: { ...json, cookie: first }, body: JSON.stringify({ password: PASSWORD }) })).json() as { totpURI: string }
    totpURI = setup.totpURI
    const confirmed = await request('/api/me/two-factor/confirm', { method: 'POST', headers: { ...json, cookie: first }, body: JSON.stringify({ code: code() }) })
    expect(confirmed.status).toBe(200)
    cookies.admin = cookieOf(confirmed) || first
    // Email set up (to a host that does not exist): every admin is emailed about it, so it is refused without.
    const email = await request('/api/email/settings', { method: 'PUT', headers: { ...json, cookie: cookies.admin }, body: JSON.stringify({ driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } }) })
    expect(email.status).toBe(200)

    const target = fakeTarget()
    const key = randomBytes(32)
    bucket.source = { target: target.target, key }
    backupId = (await runBackup(system, { db: test.db, reader: test.owner, target: target.target, key, keep: { daily: 7, weekly: 4, monthly: 6 }, dump: () => rowsDump(test.owner), mediaDriver: 'local', media: () => chunks('tar bytes'), migrations: stampedMigrations, now: () => new Date('2026-11-11T03:00:00Z') })).id
  })
  afterAll(async () => {
    bucket.source = null
    await test?.drop()
  })

  it('lists, confirms and streams the .tar to an admin, as a file to save with its size', async () => {
    const list = await request('/api/backups/downloads', { headers: { cookie: cookies.admin! } })
    expect(list.status).toBe(200)
    const [listed] = await list.json() as { id: string, bytes: number }[]
    expect(listed!.id).toBe(backupId)

    const confirm = await request('/api/instance/data/backup/confirm', { method: 'POST', headers: { ...json, cookie: cookies.admin! }, body: JSON.stringify({ password: PASSWORD, code: code(), options: { id: backupId } }) })
    expect(confirm.status).toBe(200)
    const { ticket } = await confirm.json() as { ticket: string }

    const download = await request('/api/instance/data/backup', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cookie': cookies.admin! }, body: new URLSearchParams({ ticket }).toString() })
    expect(download.status).toBe(200)
    expect(download.headers.get('content-type')).toBe('application/x-tar')
    expect(download.headers.get('content-disposition')).toContain(`filename="${backupId}.tar"`)
    expect(download.headers.get('cache-control')).toBe('no-store')
    const archive = new Uint8Array(await download.arrayBuffer())
    expect(archive.length).toBe(Number(download.headers.get('content-length')))
    expect(readTarHeader(archive.subarray(0, TAR_BLOCK))).toMatchObject({ name: 'README.md' })

    // The ticket is used up.
    const again = await request('/api/instance/data/backup', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cookie': cookies.admin! }, body: new URLSearchParams({ ticket }).toString() })
    expect(again.status).toBe(403)
  })

  it('refuses editors, tokens and other sites, and answers 404 for another kind and where backups are not set up', async () => {
    for (const path of ['/api/backups/downloads', '/api/instance/data/backup/factors']) {
      expect((await request(path, { headers: { cookie: cookies.editor! } })).status, path).toBe(403)
      expect((await request(path, { headers: { authorization: 'Bearer shade_nothing' } })).status, path).toBe(401)
    }
    expect((await request('/api/instance/data/nothing/factors', { headers: { cookie: cookies.admin! } })).status).toBe(404)
    const elsewhere = await request('/api/instance/data/backup', { method: 'POST', headers: { 'origin': 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded', 'cookie': cookies.admin! }, body: 'ticket=x' })
    expect(elsewhere.status).toBe(403)
    const saved = bucket.source
    bucket.source = null
    try {
      expect((await request('/api/backups/downloads', { headers: { cookie: cookies.editor! } })).status).toBe(403)
      expect((await request('/api/backups/downloads', { headers: { cookie: cookies.admin! } })).status).toBe(404)
      expect((await request('/api/instance/data/backup', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cookie': cookies.admin! }, body: 'ticket=x' })).status).toBe(404)
    } finally {
      bucket.source = saved
    }
  })
})
