import { createTeamAuth, createTeamMember, createAccountAuth, registerServicePortsFor, sendAccountMail, SYSTEM_ACTOR_ID } from '@shadestack/core/services'
import { hashPassword, type AccountMail } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/testing'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import { memoryRedis } from '../testing/redis.ts'
import { baseContext } from '../../src/http/context.ts'
import { signInTeam, TEST_PASSWORD as PASSWORD } from '../testing/auth.ts'
import { postJson } from '../testing/http.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * An account's link to choose a password (decision 0010): the reset email, also the one an admin sends from the
 * accounts screen, leads to the site's account page with the token in the fragment (`#reset=`), never through Better
 * Auth's `GET /reset-password/:token`, whose redirect puts the token in the site's query string, where proxies' logs
 * and analytics keep it. A leaked reset token takes over the account.
 */

const SITE = 'https://www.example.test'
const ADMIN = 'http://localhost:3000'
/** An email as the email driver gets it. */
type Sent = { to: string[], subject: string, text?: string }

describe('an account’s link to choose a password', () => {
  let test: TestDatabase
  let redis: RedisPorts

  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each database.
    redis = memoryRedis()
    await test.owner.insert(tables.providerSettings).values({ name: 'accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await test.drop()
  })

  /**
   * The real app on the test database, with editors' and accounts' Better Auth, and the accounts' emails written as
   * SHADE writes them (`sendAccountMail`) and caught by the email driver instead of sent: what lands in the inbox.
   */
  async function app(inbox: Sent[]) {
    await test.owner.insert(tables.providerSettings).values({ name: 'email', settings: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@example.test', smtp: { host: 'smtp.example.test', port: 587, secure: false, username: '' } } })
    const runtime = testRuntime({}, { redis })
    const ctx = registerServicePortsFor({ ...baseContext(runtime, 'api'), db: test.db }, { mail: { send: async (message: Sent) => void inbox.push(message) } })
    const sendMail = (mail: AccountMail) => sendAccountMail(ctx, mail)
    const accountAuth = await createAccountAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: ADMIN, siteOrigin: async () => SITE, sendMail })
    const auth = await createTeamAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: ADMIN })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE, plugins: async () => ({ plugins: [], routes: new Map(), schedules: [] }) })
    Object.defineProperty(runtime, 'accountAuth', { value: accountAuth })
    Object.defineProperty(runtime, 'auth', { value: auth })
    return { api: createApp(runtime), runtime }
  }
  type App = Awaited<ReturnType<typeof app>>
  type Api = App['api']

  let ip = 0
  const accountHeaders = (extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}`, ...extra })
  const accountPost = (api: Api, path: string, body: unknown) =>
    postJson(api, `/api/v1/account${path}`, body, accountHeaders())
  const accountGet = (api: Api, path: string) => api.request(`/api/v1/account${path}`, { headers: { 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}` } })

  /** An account with a confirmed address and PASSWORD. */
  async function visitor(email = 'vera@example.test') {
    const [row] = await test.owner.insert(tables.accounts).values({ email, name: 'Vera' }).returning()
    await test.owner.insert(tables.accountLogins).values({ id: row!.id, email: row!.email, name: row!.name, emailVerified: true })
    await test.owner.insert(tables.accountCredentials).values({ providerAccountId: row!.id, providerId: 'credential', accountId: row!.id, password: await hashPassword(PASSWORD, { line: 'accounts' }) })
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
    expect((await accountPost(api, '/password-reset', { email: 'vera@example.test', back: `${SITE}/account` })).status).toBe(200)
    await vi.waitFor(() => expect(inbox).toHaveLength(1))
    const link = linkIn(inbox[0]!)
    const token = tokenIn(link)
    expect(inbox[0]!.text).not.toContain('/api/v1/account/auth')
    expect(inbox[0]!.text).not.toContain('token=')

    // Better Auth's own link, which would redirect to the site with `?token=`: never served, in any spelling.
    for (const path of [`/auth/reset-password/${token}?callbackURL=${encodeURIComponent(`${SITE}/account`)}`, `/auth/RESET-PASSWORD/${token}?callbackURL=%2F`, `/auth//reset-password/${token}?callbackURL=%2F`]) {
      const opened = await accountGet(api, path)
      expect(opened.status, path).toBe(404)
      expect(opened.headers.get('location'), path).toBeNull()
    }

    // The token in the query string, where logs keep it, is never read, and the token stays usable.
    expect((await accountPost(api, `/password-reset/confirm?token=${token}`, { password: 'een-nieuw-wachtwoord' })).status).toBe(422)

    // The account page posts the token, in the body, with the new password; the old password stops working.
    const reset = await accountPost(api, '/password-reset/confirm', { token, password: 'een-nieuw-wachtwoord' })
    expect(reset.status).toBe(200)
    expect((await accountPost(api, '/sign-in', { email: 'vera@example.test', password: 'een-nieuw-wachtwoord' })).status).toBe(200)
    expect((await accountPost(api, '/sign-in', { email: 'vera@example.test', password: PASSWORD })).status).toBe(401)
    // A token is used once: SHADE's error, never Better Auth's.
    const again = await accountPost(api, '/password-reset/confirm', { token, password: 'nog-een-wachtwoord' })
    expect(again.status).toBe(422)
    expect(await again.json()).toMatchObject({ error: { code: 'VALIDATION', key: 'accounts.errors.linkExpired' } })
  })

  describe('sent by an admin (POST /api/accounts/:id/password-link)', () => {
    /** Signs an editor of `role` in through the admin's API; their session cookie. */
    async function editor({ api, runtime }: App, role: 'admin' | 'editor', email: string) {
      const system = { ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin' as const, name: 'CLI' } }
      await createTeamMember(system, { email, name: role, role, password: PASSWORD })
      return signInTeam(api.request.bind(api), email, { 'origin': ADMIN, 'x-forwarded-for': '198.51.100.1' })
    }
    const passwordLink = (api: Api, id: string, cookie: string) =>
      api.request(`/api/accounts/${id}/password-link`, { method: 'POST', headers: { origin: ADMIN, cookie } })

    it('sends the account the site’s account page with the token in the fragment, and the reset works', async () => {
      const inbox: Sent[] = []
      const running = await app(inbox)
      const { api } = running
      const vera = await visitor()
      const cookie = await editor(running, 'admin', 'admin@example.test')

      expect((await passwordLink(api, vera.id, cookie)).status).toBe(204)
      // The link leads back to the trusted site's account page, and nowhere else (`tokenIn`).
      await vi.waitFor(() => expect(inbox).toHaveLength(1))
      expect(inbox[0]!.to).toEqual(['vera@example.test'])
      const token = tokenIn(linkIn(inbox[0]!))

      expect((await accountPost(api, '/password-reset/confirm', { token, password: 'een-nieuw-wachtwoord' })).status).toBe(200)
      expect((await accountPost(api, '/sign-in', { email: 'vera@example.test', password: 'een-nieuw-wachtwoord' })).status).toBe(200)
      const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'accounts.password-link'))
      expect(entry).toMatchObject({ targetId: vera.id, via: 'admin' })
    })

    it('refuses an editor without the permission (403), an unknown account (404), and no session (401)', async () => {
      const inbox: Sent[] = []
      const running = await app(inbox)
      const { api } = running
      const vera = await visitor()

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
      expect(inbox).toEqual([])
    })
  })
})
