import { createAccountAuth, registerServicePortsFor, sendAccountMail } from '@shadestack/core/services'
import type { AccountMail } from '@shadestack/core/testing'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import * as tables from '@shadestack/core/testing'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../../src/bootstrap/app.ts'
import type { RedisPorts } from '../../src/redis/driver.ts'
import { memoryRedis } from '../testing/redis.ts'
import { baseContext } from '../../src/http/context.ts'
import { testApp } from '../testing/app.ts'
import { cookieOf, postJson } from '../testing/http.ts'
import { testRuntime } from '../testing/runtime.ts'

/*
 * Confirming an account's address takes the link and the account's password (decision 0010, pre-account hijacking):
 * someone who signs up with another person's address, and the mail scanner of that person's inbox opening the link,
 * never get a confirmed account, a session, or the data SHADE keeps for that address (`/data`).
 */

const SITE = 'https://www.example.test'
/** An email as the email driver gets it. */
type Sent = { to: string[], subject: string, text?: string }

describe('confirming an account’s address', () => {
  let test: TestDatabase
  let redis: RedisPorts
  let mails: AccountMail[]

  beforeEach(async () => {
    test = await createTestDatabase()
    // The instance's Redis, in memory: the rate limits count on it, afresh with each database.
    redis = memoryRedis()
    mails = []
    await test.owner.insert(tables.providerSettings).values({ name: 'accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The real app on the test database; the accounts' emails are kept here instead of sent. */
  function app() {
    return testApp(test.db, { redis, site: SITE, plugins: 'none', accountAuth: { sendMail: mail => void mails.push(mail) } })
  }
  type Api = ReturnType<typeof app>

  /**
   * The real app, with the accounts' emails written as SHADE writes them (`sendAccountMail`, the email service) and
   * caught by the email driver instead of sent: what lands in the account's inbox. `send` replaces the driver.
   */
  async function appWithInbox(inbox: Sent[], send = async (message: Sent) => void inbox.push(message)) {
    await test.owner.insert(tables.providerSettings).values({ name: 'email', settings: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@example.test', smtp: { host: 'smtp.example.test', port: 587, secure: false, username: '' } } })
    const runtime = testRuntime({}, { redis })
    const ctx = registerServicePortsFor({ ...baseContext(runtime, 'api'), db: test.db }, { mail: { send } })
    const accountAuth = createAccountAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000', siteOrigin: async () => SITE, sendMail: mail => sendAccountMail(ctx, mail) })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE })
    Object.defineProperty(runtime, 'accountAuth', { value: accountAuth })
    return createApp(runtime)
  }

  let ip = 0
  /** A fresh address per request unless one is given, so the per-IP limits stay out of the way. */
  const headers = (extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}`, ...extra })
  const post = (api: Api, path: string, body: unknown, extra: Record<string, string> = {}) =>
    postJson(api, `/api/v1/account${path}`, body, headers(extra))
  const get = (api: Api, path: string, extra: Record<string, string> = {}) =>
    api.request(`/api/v1/account${path}`, { headers: { 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}`, ...extra } })
  const tokenOf = (mail: AccountMail) => new URLSearchParams(new URL(mail.url).hash.slice(1)).get('confirm')!

  it('gives a stranger who signed up with someone else’s address nothing, even when the link is opened', async () => {
    const api = app()
    expect((await post(api, '/sign-up', { name: 'Not Ann', email: 'ann@example.test', password: 'het-wachtwoord-van-een-ander', back: `${SITE}/account` })).status).toBe(200)
    const token = tokenOf(mails[0]!)
    // Ann's mail scanner opens Better Auth's link (in any spelling): never served, nothing is confirmed, no cookie is set.
    for (const path of [`/auth/verify-email?token=${token}`, `/auth/VERIFY-EMAIL?token=${token}`, `/auth//verify-email?token=${token}`, `/auth/verify-email/?token=${token}`]) {
      const opened = await get(api, path)
      expect(opened.status, path).toBe(404)
      expect(opened.headers.getSetCookie(), path).toEqual([])
    }
    // The site's page with the token, opened by a scanner, is a static page: it confirms nothing either.
    const [ann] = await test.owner.select().from(tables.accountLogins).where(eq(tables.accountLogins.email, 'ann@example.test'))
    expect(ann!.emailVerified).toBe(false)

    // The stranger still can't sign in, so gets no session and none of the data kept for Ann's address.
    const signIn = await post(api, '/sign-in', { email: 'ann@example.test', password: 'het-wachtwoord-van-een-ander' })
    expect(signIn.status).toBe(403)
    expect(signIn.headers.getSetCookie()).toEqual([])
    expect((await get(api, '/data', { cookie: cookieOf(signIn) })).status).toBe(401)
    // And without the token (it is in Ann's inbox) there is nothing to confirm with.
    expect((await post(api, '/confirm', { token: 'a.guessed.token', password: 'het-wachtwoord-van-een-ander' })).status).toBe(422)
  })

  it('confirms with the token and the password from the site’s account page, and signs in', async () => {
    const api = app()
    await post(api, '/sign-up', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord', back: `${SITE}/account` })
    const token = tokenOf(mails[0]!)

    const wrong = await post(api, '/confirm', { token, password: 'een-ander-wachtwoord' })
    expect(wrong.status).toBe(401)
    expect(await wrong.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
    expect(wrong.headers.getSetCookie()).toEqual([])

    const confirmed = await post(api, '/confirm', { token, password: 'een-lang-wachtwoord' })
    expect(confirmed.status).toBe(200)
    expect(await confirmed.json()).toEqual({ ok: true })
    expect(confirmed.headers.get('access-control-allow-credentials')).toBe('true')
    expect(cookieOf(confirmed)).toMatch(/^shade_account\.session_token=/)
    const data = await get(api, '/data', { cookie: cookieOf(confirmed) })
    expect(data.status).toBe(200)
    expect(await data.json()).toMatchObject({ email: 'ann@example.test' })
  })

  it('runs the whole flow from the email as sent: sign-up, the link in it, the account page with a wrong and the right password', async () => {
    const inbox: Sent[] = []
    const api = await appWithInbox(inbox)
    expect((await post(api, '/sign-up', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord', back: `${SITE}/account` })).status).toBe(200)
    expect(inbox).toHaveLength(1)
    expect(inbox[0]!.to).toEqual(['ann@example.test'])
    const links = inbox[0]!.text!.match(/https?:\/\/\S+/g) ?? []
    expect(links).toHaveLength(1)
    // The link is the site's account page with the token in the fragment: opening it sends the token to no server.
    const link = new URL(links[0]!)
    expect(`${link.origin}${link.pathname}${link.search}`).toBe(`${SITE}/account`)
    const token = new URLSearchParams(link.hash.slice(1)).get('confirm')!
    expect(token).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/)

    // The account page posts the token with the password: a wrong one is refused and confirms nothing.
    const wrong = await post(api, '/confirm', { token, password: 'een-ander-wachtwoord' })
    expect(wrong.status).toBe(401)
    expect(wrong.headers.getSetCookie()).toEqual([])
    const [before] = await test.owner.select().from(tables.accountLogins).where(eq(tables.accountLogins.email, 'ann@example.test'))
    expect(before!.emailVerified).toBe(false)

    // The right one confirms the address and signs in.
    const confirmed = await post(api, '/confirm', { token, password: 'een-lang-wachtwoord' })
    expect(confirmed.status).toBe(200)
    const [after] = await test.owner.select().from(tables.accountLogins).where(eq(tables.accountLogins.email, 'ann@example.test'))
    expect(after!.emailVerified).toBe(true)
    expect((await get(api, '/data', { cookie: cookieOf(confirmed) })).status).toBe(200)
    expect((await post(api, '/sign-in', { email: 'ann@example.test', password: 'een-lang-wachtwoord' })).status).toBe(200)
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'accounts.confirm'))
    expect(entry).toMatchObject({ targetId: after!.id, via: 'api', actorId: null })
  })

  it('answers a sign-up whose email could not be sent like any other, keeps the account unconfirmed and shows the failure', async () => {
    // SHADE never fails a sign-up over its email (`sendAccountMail`, the email service), so the answer never tells
    // whether the address had an account; Better Auth goes the same way since 1.7.21. The Email screen shows the failure.
    const api = await appWithInbox([], () => Promise.reject(new Error('The mail server is down')))
    const fresh = await post(api, '/sign-up', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord', back: `${SITE}/account` })
    const again = await post(api, '/sign-up', { name: 'Ann', email: 'ann@example.test', password: 'nog-een-wachtwoord', back: `${SITE}/account` })
    expect([fresh.status, again.status]).toEqual([200, 200])
    expect(await again.json()).toEqual(await fresh.json())
    const [ann] = await test.owner.select().from(tables.accountLogins).where(eq(tables.accountLogins.email, 'ann@example.test'))
    expect(ann!.emailVerified).toBe(false)
    // The email log is the email part's own table, read here as the Email screen lists it.
    const logged = await test.owner.execute<{ to: string[], source: string, status: string }>(sql`select "to", source, status from email_log order by created_at`)
    expect([...logged]).toEqual([
      { to: ['ann@example.test'], source: 'accounts', status: 'failed' },
      { to: ['ann@example.test'], source: 'accounts', status: 'failed' }
    ])
  })

  it('refuses another site’s page, malformed input, and works only while accounts are on', async () => {
    const api = app()
    await post(api, '/sign-up', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord' })
    const token = tokenOf(mails[0]!)
    // Another site posting someone's token and password would sign that browser in to their account.
    expect((await post(api, '/confirm', { token, password: 'een-lang-wachtwoord' }, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post(api, '/confirm', { token, password: 'een-lang-wachtwoord' }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await post(api, '/confirm', { token })).status).toBe(422)
    expect((await post(api, '/confirm', { token, password: 'x'.repeat(257) })).status).toBe(422)

    await test.owner.update(tables.providerSettings).set({ settings: { enabled: false } }).where(eq(tables.providerSettings.name, 'accounts'))
    expect((await post(api, '/confirm', { token, password: 'een-lang-wachtwoord' })).status).toBe(404)
    const [ann] = await test.owner.select().from(tables.accountLogins)
    expect(ann!.emailVerified).toBe(false)
  })

  it('limits confirming to ten a minute per address', async () => {
    const api = app()
    const one = { 'x-forwarded-for': '198.51.100.9' }
    for (let i = 0; i < 10; i++) expect((await post(api, '/confirm', { token: 'x.y.z', password: 'een-wachtwoord' }, one)).status).toBe(422)
    const refused = await post(api, '/confirm', { token: 'x.y.z', password: 'een-wachtwoord' }, one)
    expect(refused.status).toBe(429)
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'protection.rate-limited'))
    expect(entry).toMatchObject({ targetId: 'account.confirm', via: 'api' })
  })

  it('limits guessing the password with one link to ten a quarter hour, however many addresses ask', async () => {
    const api = app()
    await post(api, '/sign-up', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord' })
    const token = tokenOf(mails[0]!)
    for (let i = 0; i < 10; i++) expect((await post(api, '/confirm', { token, password: `gok-${i}-wachtwoord` })).status).toBe(401)
    const refused = await post(api, '/confirm', { token, password: 'een-lang-wachtwoord' })
    expect(refused.status).toBe(429)
    const [ann] = await test.owner.select().from(tables.accountLogins)
    expect(ann!.emailVerified).toBe(false)
  })
})
