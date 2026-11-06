import { createTeamAuth, createTeamMember, createUserAuth, hashPassword, sendUserMail, SYSTEM_ACTOR_ID, type UserMail } from '@shadestack/core/services'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/tables'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { createRuntime } from '../../src/bootstrap/runtime'
import type { RedisPorts } from '../../src/redis/driver'
import { memoryRedis } from '../testing/redis'
import { loadConfig } from '../../src/config'
import { baseContext } from '../../src/http/context'

/*
 * A user's link to choose a password (decision 0006): the reset email, also the one an admin sends from the
 * users screen, leads to the site's account page with the token in the fragment (`#reset=`), never through Better
 * Auth's `GET /reset-password/:token`, whose redirect puts the token in the site's query string, where proxies' logs
 * and analytics keep it. A leaked reset token takes over the account.
 */

const SITE = 'https://www.example.test'
const ADMIN = 'http://localhost:3000'
const PASSWORD = 'een-lang-wachtwoord'
/** An email as the email driver gets it. */
type Sent = { to: string[], subject: string, text?: string }

describe.skipIf(!TEST_DATABASE_URL)('a user’s link to choose a password', () => {
  let test: TestDatabase
  let redis: RedisPorts

  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each database.
    redis = memoryRedis()
    await test.db.insert(tables.capabilitySettings).values({ name: 'user-accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await test.drop()
  })

  /**
   * The real app on the test database, with editors' and users' Better Auth, and the users' emails written as
   * SHADE writes them (`sendUserMail`) and caught by the email driver instead of sent: what lands in the inbox.
   */
  async function app(inbox: Sent[]) {
    await test.db.insert(tables.capabilitySettings).values({ name: 'email', settings: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@example.test', smtp: { host: 'smtp.example.test', port: 587, secure: false, username: '' } } })
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:test@127.0.0.1:1' }), { redis })
    const ctx = { ...baseContext(runtime, 'api'), db: test.db, mail: { send: async (message: Sent) => void inbox.push(message) } }
    const sendMail = (mail: UserMail) => sendUserMail(ctx, mail)
    const userAuth = await createUserAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: ADMIN, siteOrigin: async () => SITE, sendMail })
    const auth = await createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: ADMIN })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => ({ plugins: [], routes: new Map(), hooks: { run: async () => {} }, schedules: [] }) })
    Object.defineProperty(runtime, 'userAuth', { value: userAuth })
    Object.defineProperty(runtime, 'auth', { value: auth })
    return { api: createApp(runtime), runtime, userAuth }
  }
  type App = Awaited<ReturnType<typeof app>>
  type Api = App['api']

  let ip = 0
  const userHeaders = (extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}`, ...extra })
  const userPost = (api: Api, path: string, body: unknown) =>
    api.request(`/api/v1/user${path}`, { method: 'POST', body: JSON.stringify(body), headers: userHeaders() })
  const userGet = (api: Api, path: string) => api.request(`/api/v1/user${path}`, { headers: { 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}` } })

  /** A user with a confirmed address and PASSWORD. */
  async function visitor(email = 'vera@example.test') {
    const [row] = await test.db.insert(tables.users).values({ email, name: 'Vera', emailVerified: true }).returning()
    await test.db.insert(tables.userAccounts).values({ accountId: row!.id, providerId: 'credential', userId: row!.id, password: await hashPassword(PASSWORD, { line: 'users' }) })
    return row!
  }

  /** The only link in an email. */
  function linkIn(sent: Sent): URL {
    const links = sent.text!.match(/https?:\/\/\S+/g) ?? []
    expect(links).toHaveLength(1)
    return new URL(links[0]!)
  }

  /** The reset token in a link, which must be in its fragment only. */
  function tokenIn(link: URL): string {
    expect(`${link.origin}${link.pathname}${link.search}`).toBe(`${SITE}/account`)
    expect([...new URLSearchParams(link.hash.slice(1)).keys()]).toEqual(['reset'])
    return new URLSearchParams(link.hash.slice(1)).get('reset')!
  }

  it('runs the whole reset from the email as sent: the token only in the fragment, Better Auth’s redirect refused', async () => {
    const inbox: Sent[] = []
    const { api } = await app(inbox)
    await visitor()
    expect((await userPost(api, '/auth/request-password-reset', { email: 'vera@example.test', redirectTo: `${SITE}/account` })).status).toBe(200)
    await vi.waitFor(() => expect(inbox).toHaveLength(1))
    const link = linkIn(inbox[0]!)
    const token = tokenIn(link)
    expect(inbox[0]!.text).not.toContain('/api/v1/user/auth')
    expect(inbox[0]!.text).not.toContain('token=')

    // Better Auth's own link, which would redirect to the site with `?token=`: 404 in any spelling, no redirect.
    for (const path of [`/auth/reset-password/${token}?callbackURL=${encodeURIComponent(`${SITE}/account`)}`, `/auth/RESET-PASSWORD/${token}?callbackURL=%2F`, `/auth//reset-password/${token}?callbackURL=%2F`]) {
      const opened = await userGet(api, path)
      expect(opened.status, path).toBe(404)
      expect(opened.headers.get('location'), path).toBeNull()
    }

    // The token in the query string, where logs keep it, is refused, and the token stays usable.
    expect((await userPost(api, `/auth/reset-password?token=${token}`, { newPassword: 'een-nieuw-wachtwoord' })).status).toBe(422)

    // The account page posts the token, in the body, with the new password; the old password stops working.
    const reset = await userPost(api, '/auth/reset-password', { token, newPassword: 'een-nieuw-wachtwoord' })
    expect(reset.status).toBe(200)
    expect((await userPost(api, '/auth/sign-in/email', { email: 'vera@example.test', password: 'een-nieuw-wachtwoord' })).status).toBe(200)
    expect((await userPost(api, '/auth/sign-in/email', { email: 'vera@example.test', password: PASSWORD })).status).toBe(401)
    // A token is used once.
    expect((await userPost(api, '/auth/reset-password', { token, newPassword: 'nog-een-wachtwoord' })).status).toBe(400)
  })

  describe('sent by an admin (POST /api/users/:id/password-link)', () => {
    /** Signs an editor of `role` in through the admin's API; their session cookie. */
    async function editor({ api, runtime }: App, role: 'admin' | 'editor', email: string) {
      const system = { ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin' as const, name: 'CLI' } }
      await createTeamMember(system, { email, name: role, role, password: 'a long enough password' })
      const signedIn = await api.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'a long enough password' }), headers: { 'content-type': 'application/json', 'origin': ADMIN, 'x-forwarded-for': '198.51.100.1' } })
      expect(signedIn.status).toBe(200)
      return signedIn.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')
    }
    const passwordLink = (api: Api, id: string, cookie: string) =>
      api.request(`/api/users/${id}/password-link`, { method: 'POST', headers: { origin: ADMIN, cookie } })

    it('sends the user the site’s account page with the token in the fragment, and the reset works', async () => {
      const inbox: Sent[] = []
      const running = await app(inbox)
      const { api, userAuth } = running
      const vera = await visitor()
      const asked = vi.spyOn(userAuth.api, 'requestPasswordReset')
      const cookie = await editor(running, 'admin', 'admin@example.test')

      expect((await passwordLink(api, vera.id, cookie)).status).toBe(204)
      // Better Auth is asked to send the user back to the trusted site's account page, and nowhere else.
      expect(asked).toHaveBeenCalledOnce()
      expect(asked.mock.calls[0]![0]).toMatchObject({ body: { email: 'vera@example.test', redirectTo: `${SITE}/account` } })
      await vi.waitFor(() => expect(inbox).toHaveLength(1))
      expect(inbox[0]!.to).toEqual(['vera@example.test'])
      const token = tokenIn(linkIn(inbox[0]!))

      expect((await userPost(api, '/auth/reset-password', { token, newPassword: 'een-nieuw-wachtwoord' })).status).toBe(200)
      expect((await userPost(api, '/auth/sign-in/email', { email: 'vera@example.test', password: 'een-nieuw-wachtwoord' })).status).toBe(200)
      const [entry] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'users.password-link'))
      expect(entry).toMatchObject({ targetId: vera.id, via: 'admin' })
    })

    it('refuses an editor without the permission (403), an unknown user (404), and no session (401)', async () => {
      const inbox: Sent[] = []
      const running = await app(inbox)
      const { api, userAuth } = running
      const vera = await visitor()
      const asked = vi.spyOn(userAuth.api, 'requestPasswordReset')

      const editorCookie = await editor(running, 'editor', 'editor@example.test')
      const forbidden = await passwordLink(api, vera.id, editorCookie)
      expect(forbidden.status).toBe(403)
      expect(await forbidden.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })

      const adminCookie = await editor(running, 'admin', 'admin@example.test')
      const unknown = await passwordLink(api, '00000000-0000-4000-8000-000000000000', adminCookie)
      expect(unknown.status).toBe(404)
      expect(await unknown.json()).toMatchObject({ error: { code: 'NOT_FOUND' } })
      expect((await passwordLink(api, 'not-a-uuid', adminCookie)).status).toBe(404)

      expect((await passwordLink(api, vera.id, '')).status).toBe(401)
      expect(asked).not.toHaveBeenCalled()
      expect(inbox).toEqual([])
    })
  })
})
