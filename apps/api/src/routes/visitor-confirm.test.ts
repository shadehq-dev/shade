import { createVisitorAuth, type VisitorMail } from '@shadecms/shade/core'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '@shadecms/shade/db/testing'
import * as tables from '@shadecms/shade/tables'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../bootstrap/app'
import { createRuntime } from '../bootstrap/runtime'
import { loadConfig } from '../config'

/*
 * Confirming a visitor's address takes the link and the account's password (decision 0069, pre-account hijacking):
 * someone who signs up with another person's address, and the mail scanner of that person's inbox opening the link,
 * never get a confirmed account, a session, or the data SHADE keeps for that address (`/account/data`).
 */

const SITE = 'https://www.example.test'

describe.skipIf(!TEST_DATABASE_URL)('confirming a visitor’s address', () => {
  let test: TestDatabase
  let mails: VisitorMail[]

  beforeEach(async () => {
    test = await createTestDatabase()
    mails = []
    await test.db.insert(tables.serviceSettings).values({ name: 'visitor-accounts', settings: { enabled: true } })
  })
  afterEach(async () => {
    await test.drop()
  })

  /** The real app on the test database; the visitors' emails are kept here instead of sent. */
  function app() {
    const runtime = createRuntime(loadConfig({ DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test', APP_SECRET: 'x'.repeat(32) }))
    const visitorAuth = createVisitorAuth({ db: test.db, secret: 'x'.repeat(32), baseURL: 'http://localhost:3000', siteOrigin: async () => SITE, sendMail: async mail => void mails.push(mail) })
    Object.assign(runtime, { db: test.db, siteOrigin: async () => SITE })
    Object.defineProperty(runtime, 'visitorAuth', { value: visitorAuth })
    return createApp(runtime)
  }
  type Api = ReturnType<typeof app>

  let ip = 0
  /** A fresh address per request unless one is given, so the per-IP limits stay out of the way. */
  const headers = (extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}`, ...extra })
  const post = (api: Api, path: string, body: unknown, extra: Record<string, string> = {}) =>
    api.request(`/api/v1/visitor${path}`, { method: 'POST', body: JSON.stringify(body), headers: headers(extra) })
  const get = (api: Api, path: string, extra: Record<string, string> = {}) =>
    api.request(`/api/v1/visitor${path}`, { headers: { 'origin': SITE, 'x-forwarded-for': `203.0.113.${++ip % 250}`, ...extra } })
  const cookiesOf = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')
  const tokenOf = (mail: VisitorMail) => new URL(mail.url).searchParams.get('confirm')!

  it('gives a stranger who signed up with someone else’s address nothing, even when the link is opened', async () => {
    const api = app()
    expect((await post(api, '/auth/sign-up/email', { name: 'Not Ann', email: 'ann@example.test', password: 'het-wachtwoord-van-een-ander', callbackURL: `${SITE}/account` })).status).toBe(200)
    const token = tokenOf(mails[0]!)
    // Ann's mail scanner opens Better Auth's link (in any spelling): nothing is confirmed, no cookie is set.
    for (const path of [`/auth/verify-email?token=${token}`, `/auth/VERIFY-EMAIL?token=${token}`, `/auth//verify-email?token=${token}`, `/auth/verify-email/?token=${token}`]) {
      const opened = await get(api, path)
      expect(opened.status, path).toBe(404)
      expect(opened.headers.getSetCookie(), path).toEqual([])
    }
    // The site's page with the token, opened by a scanner, is a static page: it confirms nothing either.
    const [ann] = await test.db.select().from(tables.visitors).where(eq(tables.visitors.email, 'ann@example.test'))
    expect(ann!.emailVerified).toBe(false)

    // The stranger still can't sign in, so gets no session and none of the data kept for Ann's address.
    const signIn = await post(api, '/auth/sign-in/email', { email: 'ann@example.test', password: 'het-wachtwoord-van-een-ander' })
    expect(signIn.status).toBe(403)
    expect(signIn.headers.getSetCookie()).toEqual([])
    expect((await get(api, '/account/data', { cookie: cookiesOf(signIn) })).status).toBe(401)
    // And without the token (it is in Ann's inbox) there is nothing to confirm with.
    expect((await post(api, '/account/confirm', { token: 'a.guessed.token', password: 'het-wachtwoord-van-een-ander' })).status).toBe(422)
  })

  it('confirms with the token and the password from the site’s account page, and signs in', async () => {
    const api = app()
    await post(api, '/auth/sign-up/email', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord', callbackURL: `${SITE}/account` })
    const token = tokenOf(mails[0]!)

    const wrong = await post(api, '/account/confirm', { token, password: 'een-ander-wachtwoord' })
    expect(wrong.status).toBe(401)
    expect(await wrong.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
    expect(wrong.headers.getSetCookie()).toEqual([])

    const confirmed = await post(api, '/account/confirm', { token, password: 'een-lang-wachtwoord' })
    expect(confirmed.status).toBe(200)
    expect(await confirmed.json()).toEqual({ ok: true })
    expect(confirmed.headers.get('access-control-allow-credentials')).toBe('true')
    expect(cookiesOf(confirmed)).toMatch(/^shade_visitor\.session_token=/)
    const data = await get(api, '/account/data', { cookie: cookiesOf(confirmed) })
    expect(data.status).toBe(200)
    expect(await data.json()).toMatchObject({ email: 'ann@example.test' })
  })

  it('refuses another site’s page, malformed input, and works only while accounts are on', async () => {
    const api = app()
    await post(api, '/auth/sign-up/email', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord' })
    const token = tokenOf(mails[0]!)
    // Another site posting someone's token and password would sign that browser in to their account.
    expect((await post(api, '/account/confirm', { token, password: 'een-lang-wachtwoord' }, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post(api, '/account/confirm', { token, password: 'een-lang-wachtwoord' }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await post(api, '/account/confirm', { token })).status).toBe(422)
    expect((await post(api, '/account/confirm', { token, password: 'x'.repeat(257) })).status).toBe(422)

    await test.db.update(tables.serviceSettings).set({ settings: { enabled: false } }).where(eq(tables.serviceSettings.name, 'visitor-accounts'))
    expect((await post(api, '/account/confirm', { token, password: 'een-lang-wachtwoord' })).status).toBe(404)
    const [ann] = await test.db.select().from(tables.visitors)
    expect(ann!.emailVerified).toBe(false)
  })

  it('limits confirming to ten a minute per address', async () => {
    const api = app()
    const one = { 'x-forwarded-for': '198.51.100.9' }
    for (let i = 0; i < 10; i++) expect((await post(api, '/account/confirm', { token: 'x.y.z', password: 'een-wachtwoord' }, one)).status).toBe(422)
    const refused = await post(api, '/account/confirm', { token: 'x.y.z', password: 'een-wachtwoord' }, one)
    expect(refused.status).toBe(429)
    const [entry] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'protection.rate-limited'))
    expect(entry).toMatchObject({ targetId: 'visitor.account.confirm', via: 'api' })
  })

  it('limits guessing the password with one link to ten a quarter hour, however many addresses ask', async () => {
    const api = app()
    await post(api, '/auth/sign-up/email', { name: 'Ann', email: 'ann@example.test', password: 'een-lang-wachtwoord' })
    const token = tokenOf(mails[0]!)
    for (let i = 0; i < 10; i++) expect((await post(api, '/account/confirm', { token, password: `gok-${i}-wachtwoord` })).status).toBe(401)
    const refused = await post(api, '/account/confirm', { token, password: 'een-lang-wachtwoord' })
    expect(refused.status).toBe(429)
    const [ann] = await test.db.select().from(tables.visitors)
    expect(ann!.emailVerified).toBe(false)
  })
})
