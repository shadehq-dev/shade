import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { updateEmailSettings } from '../../email/server/email'
import { createEditorAuth } from '../../users/server/auth'
import { createVisitorAuth, type VisitorMail } from './auth'
import { deleteVisitor, getVisitorAccountSettings, isVisitorAccountsOn, linkLanguage, listVisitors, resendVisitorConfirmation, signOutVisitor, updateVisitor, updateVisitorAccountSettings } from './visitors'

const SECRET = 'a-test-secret-that-is-long-enough-to-use'
const SITE = 'http://localhost:4321'
const API = 'http://localhost:3000'

describe.skipIf(!TEST_DATABASE_URL)('visitor accounts', () => {
  let test: TestDatabase
  let mails: VisitorMail[]

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    mails = []
    await test.db.delete(tables.visitors)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const auth = () => createVisitorAuth({ db: test.db, secret: SECRET, baseURL: API, siteOrigin: async () => SITE, sendMail: async mail => void mails.push(mail) })
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    auth().handler(new Request(`${API}/api/v1/visitor/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'origin': SITE, ...headers }, body: JSON.stringify(body) }))
  const get = (path: string, headers: Record<string, string> = {}) =>
    auth().handler(new Request(`${API}/api/v1/visitor/auth${path}`, { headers: { origin: SITE, ...headers } }))
  /** The cookies a response sets, as a request `cookie` header. */
  const cookiesOf = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')

  it('signs up, confirms by email, then signs in; an unconfirmed visitor cannot', async () => {
    expect((await post('/sign-up/email', { name: 'Ann de Vries', email: 'Ann@Example.org', password: 'een-lang-wachtwoord', callbackURL: `${SITE}/account` })).ok).toBe(true)
    expect(mails).toMatchObject([{ kind: 'verify', to: 'ann@example.org', name: 'Ann de Vries' }])
    // The way back is in the link: the email's language comes from it (linkLanguage).
    expect(new URL(mails[0]!.url).searchParams.get('callbackURL')).toBe(`${SITE}/account`)

    const refused = await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    expect(refused.status).toBe(403)

    // Following the link confirms the address and signs in, back on the site.
    const confirmed = await get(new URL(mails[0]!.url).pathname.replace('/api/v1/visitor/auth', '') + new URL(mails[0]!.url).search)
    expect(confirmed.status).toBe(302)
    expect(confirmed.headers.get('location')).toBe(`${SITE}/account`)
    const session = await (await get('/get-session', { cookie: cookiesOf(confirmed) })).json() as { user: { email: string, emailVerified: boolean } }
    expect(session.user).toMatchObject({ email: 'ann@example.org', emailVerified: true })

    const signedIn = await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    expect(signedIn.ok).toBe(true)
    expect(cookiesOf(signedIn)).toMatch(/^shade_visitor\.session_token=/)
  })

  it('lets visitors delete their own account, audited; a stale session needs the password', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await get(new URL(mails[0]!.url).pathname.replace('/api/v1/visitor/auth', '') + new URL(mails[0]!.url).search)
    const cookie = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' }))

    // A session signed in two hours ago is not fresh: deleting needs the password then.
    await test.db.update(tables.visitorSessions).set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
    expect((await post('/delete-user', {}, { cookie })).ok).toBe(false)
    expect(await test.db.$count(tables.visitors)).toBe(1)
    expect((await post('/delete-user', { password: 'een-lang-wachtwoord' }, { cookie })).ok).toBe(true)
    expect(await test.db.$count(tables.visitors)).toBe(0)

    const [entry] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.targetType, 'visitor'))
    expect(entry).toMatchObject({ summary: 'A visitor deleted their own account', via: 'api', actorId: null })
    expect(JSON.stringify(entry)).not.toContain('ann@example.org')
  })

  it('resets a forgotten password by email', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await test.db.update(tables.visitors).set({ emailVerified: true })
    expect((await post('/request-password-reset', { email: 'ann@example.org', redirectTo: `${SITE}/account` })).ok).toBe(true)
    const reset = mails.find(mail => mail.kind === 'reset')!
    expect(new URL(reset.url).searchParams.get('callbackURL')).toBe(`${SITE}/account`)
    // The link leads to the site with a token; the site posts the new password with it.
    const landing = await get(new URL(reset.url).pathname.replace('/api/v1/visitor/auth', '') + new URL(reset.url).search)
    const token = new URL(landing.headers.get('location')!).searchParams.get('token')!
    expect((await post('/reset-password', { token, newPassword: 'een-nieuw-wachtwoord' })).ok).toBe(true)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-nieuw-wachtwoord' })).ok).toBe(true)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })).ok).toBe(false)
  })

  it('signs out whoever signed up with someone else’s address once the owner resets the password (decision 0069)', async () => {
    // Someone signs up with Ann's address and a password of their own, before she does.
    await post('/sign-up/email', { name: 'Not Ann', email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })
    // They can't sign in while the address is unconfirmed.
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })).status).toBe(403)
    // Ann follows the confirmation link that reached her inbox: the address is hers, the password isn't, and the
    // stranger signs in with it.
    const confirmed = await get(new URL(mails[0]!.url).pathname.replace('/api/v1/visitor/auth', '') + new URL(mails[0]!.url).search)
    const anns = cookiesOf(confirmed)
    const strangers = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' }))
    expect(strangers).toMatch(/^shade_visitor\.session_token=/)

    // A reset proves the mailbox: every session ends, the stranger's included, and their password no longer works.
    await post('/request-password-reset', { email: 'ann@example.org', redirectTo: `${SITE}/account` })
    const reset = mails.find(mail => mail.kind === 'reset')!
    const landing = await get(new URL(reset.url).pathname.replace('/api/v1/visitor/auth', '') + new URL(reset.url).search)
    const token = new URL(landing.headers.get('location')!).searchParams.get('token')!
    expect((await post('/reset-password', { token, newPassword: 'anns-eigen-wachtwoord' })).ok).toBe(true)

    const sessionOf = async (cookie: string) => await (await get('/get-session', { cookie })).json() as unknown
    expect(await sessionOf(strangers)).toBeNull()
    expect(await sessionOf(anns)).toBeNull()
    expect(await test.db.$count(tables.visitorSessions)).toBe(0)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })).ok).toBe(false)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'anns-eigen-wachtwoord' })).ok).toBe(true)
  })

  it('keeps visitors out of the admin: an editor session is not a visitor session, and the other way round', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await test.db.update(tables.visitors).set({ emailVerified: true })
    const visitor = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' }))
    const editors = createEditorAuth({ db: test.db, secret: SECRET, baseURL: API })
    expect(await editors.api.getSession({ headers: new Headers({ cookie: visitor }) })).toBeNull()
    // Even a visitor token under the editors' cookie name does not verify (other key, other table).
    const forged = visitor.replace('shade_visitor.session_token', 'shade.session_token')
    expect(await editors.api.getSession({ headers: new Headers({ cookie: forged }) })).toBeNull()
  })

  it('is switched on by admins once email works; admins list and delete visitors', async () => {
    expect(await isVisitorAccountsOn(test.db)).toBe(false)
    await expect(updateVisitorAccountSettings(ctx(), { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    await updateEmailSettings(ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    await expect(updateVisitorAccountSettings(ctx('editor'), { enabled: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await updateVisitorAccountSettings(ctx(), { enabled: true })).toEqual({ enabled: true, emailReady: true })
    expect((await getVisitorAccountSettings(ctx())).enabled).toBe(true)

    await post('/sign-up/email', { name: 'Ann de Vries', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await post('/sign-up/email', { name: 'Bob', email: 'bob@example.org', password: 'een-lang-wachtwoord' })
    expect((await listVisitors(ctx(), { search: 'vries' })).items).toMatchObject([{ name: 'Ann de Vries', emailVerified: false }])
    const bob = (await listVisitors(ctx(), { search: 'bob' })).items[0]!
    await deleteVisitor(ctx(), bob.id)
    expect((await listVisitors(ctx(), {})).total).toBe(1)
    await expect(deleteVisitor(ctx(), bob.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('lets admins help a visitor: resend the confirmation, confirm by hand, correct the name, sign them out', async () => {
    await post('/sign-up/email', { name: 'Ann de Vris', email: 'ann@example.org', password: 'een-lang-wachtwoord', callbackURL: `${SITE}/account` })
    const ann = (await listVisitors(ctx(), {})).items[0]!
    expect(ann).toMatchObject({ emailVerified: false, sessions: 0 })

    // The email never arrived: send it again (the route passes Better Auth's sender in).
    const sent: string[] = []
    await resendVisitorConfirmation(ctx(), ann.id, async email => void sent.push(email))
    expect(sent).toEqual(['ann@example.org'])
    await expect(resendVisitorConfirmation(ctx('editor'), ann.id, async () => {})).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Or confirmed by hand, and the typo in the name corrected.
    expect(await updateVisitor(ctx(), ann.id, { name: 'Ann de Vries', emailVerified: true })).toMatchObject({ name: 'Ann de Vries', emailVerified: true })
    await expect(resendVisitorConfirmation(ctx(), ann.id, async () => {})).rejects.toMatchObject({ code: 'CONFLICT' })

    // Signed in on a shared computer: end every session.
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })).ok).toBe(true)
    expect((await listVisitors(ctx(), {})).items[0]!.sessions).toBe(1)
    expect(await signOutVisitor(ctx(), ann.id)).toEqual({ ended: 1 })
    expect((await listVisitors(ctx(), {})).items[0]!.sessions).toBe(0)

    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.targetId, ann.id))
    expect(audit.map(entry => entry.action).sort()).toEqual(['visitors.confirmation', 'visitors.sign-out', 'visitors.update'])
    expect(JSON.stringify(audit)).not.toContain('ann@example.org')
  })
})

describe('linkLanguage', () => {
  const languages = { default: 'nl', others: [{ code: 'en' }] }
  it('writes visitor emails in the language of the page they came from', () => {
    expect(linkLanguage('https://www.example.org/api/v1/visitor/auth/verify-email?token=x&callbackURL=https%3A%2F%2Fwww.example.org%2Fen%2Faccount', languages)).toBe('en')
    expect(linkLanguage('https://www.example.org/api/v1/visitor/auth/verify-email?token=x&callbackURL=https%3A%2F%2Fwww.example.org%2Faccount', languages)).toBe('nl')
    expect(linkLanguage('https://www.example.org/api/v1/visitor/auth/reset-password/x?callbackURL=%2Fde%2Faccount', languages)).toBe('nl')
    expect(linkLanguage('not a url', languages)).toBe('nl')
  })
})
