import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { EmailDriver } from '../../../../features/email/server/drivers/types.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { advisoryLock } from '../../../../kernel/db/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
import { teamBetterAuth } from '../../../../features/team/server/auth.ts'
// kv's privacy entry: what plugins keep for an account goes with their account (decision 0018).
import '../../../../features/kv/server/manifest.ts'
// Contacts listen for sign-ins (decision 0053 point 6.3), as the API loads them.
import '../../../../business/contacts/server/contacts.ts'
import { accountPage, confirmationLink, resetLink, type AccountMail } from '../../../../features/accounts/server/auth-loader.ts'
import { confirmAccountAddress, signUpAccount, accountBetterAuth } from '../../../../features/accounts/server/auth.ts'
import { deleteAccount, getAccountSettings, isAccountsOn, linkLanguage, listAccounts, resendAccountConfirmation, sendAccountMail, sendAccountPasswordLink, signOutAccount, updateAccount, updateAccountSettings } from '../../../../features/accounts/server/accounts.ts'
import { setLimits } from '../../../../features/limits/server/limits.ts'
import { registerAccountData } from '../../../../features/privacy/server/privacy.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const SECRET = 'a-test-secret-that-is-long-enough-to-use'
const SITE = 'http://localhost:4321'
const API = 'http://localhost:3000'

describe('accounts', () => {
  let test: TestDatabase
  let mails: AccountMail[]

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    mails = []
    await test.db.delete(tables.accounts)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })

  // Better Auth's instance itself (auth.ts): these tests hold its options to what decision 0006 relies on, through its
  // own endpoints, which SHADE never serves; the account API's routes over it are tested in apps/api.
  const auth = async () => accountBetterAuth({ db: test.db, secret: SECRET, baseURL: API, siteOrigin: async () => SITE, sendMail: async mail => void mails.push(mail) })
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
    (await auth()).handler(new Request(`${API}/api/v1/account/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'origin': SITE, ...headers }, body: JSON.stringify(body) }))
  const get = async (path: string, headers: Record<string, string> = {}) =>
    (await auth()).handler(new Request(`${API}/api/v1/account/auth${path}`, { headers: { origin: SITE, ...headers } }))
  /** The cookies a response sets, as a request `cookie` header. */
  const cookiesOf = (response: Response) => response.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')

  /** The token in a confirmation email: the link leads to the site's account page with it in the fragment (decision 0006). */
  const tokenOf = (mail: AccountMail) => new URLSearchParams(new URL(mail.url).hash.slice(1)).get('confirm')!
  /** Confirms an address as the account page does: the token from the email, with the password. */
  const confirm = async (token: string, password: string) => confirmAccountAddress(await auth(), test.db, { token, password }, new Headers())
  /** The token in a reset email: the site's account page with it in the fragment, `#reset=` (decision 0006). */
  const resetTokenOf = (mail: AccountMail) => new URLSearchParams(new URL(mail.url).hash.slice(1)).get('reset')!
  /** Better Auth's own confirmation link, as a mail scanner or a stranger would try it. */
  const verifyLink = (token: string) => `/verify-email?token=${token}&callbackURL=${encodeURIComponent(`${SITE}/account`)}`
  const verified = async (email: string) => (await test.db.select().from(tables.accountLogins).where(eq(tables.accountLogins.email, email)))[0]?.emailVerified

  it('signs up, confirms with the link and the password, then signs in; an unconfirmed account cannot', async () => {
    expect((await post('/sign-up/email', { name: 'Ann de Vries', email: 'Ann@Example.org', password: 'een-lang-wachtwoord', callbackURL: `${SITE}/en/account` })).ok).toBe(true)
    expect(mails).toMatchObject([{ kind: 'verify', to: 'ann@example.org', name: 'Ann de Vries' }])
    // The link leads to the page the account signed up on, with the token in the fragment, which never reaches a
    // server, a proxy's log or analytics: never to Better Auth's GET.
    const link = new URL(mails[0]!.url)
    expect(`${link.origin}${link.pathname}`).toBe(`${SITE}/en/account`)
    expect(link.search).toBe('')
    expect([...new URLSearchParams(link.hash.slice(1)).keys()]).toEqual(['confirm'])
    expect(linkLanguage(mails[0]!.url, { default: 'nl', others: [{ code: 'en' }] })).toBe('en')

    const refused = await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    expect(refused.status).toBe(403)

    // The token alone confirms nothing, a wrong password neither.
    expect((await get(verifyLink(tokenOf(mails[0]!)))).status).toBe(404)
    await expect(confirm(tokenOf(mails[0]!), 'een-ander-wachtwoord')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(await verified('ann@example.org')).toBe(false)

    // With the password: confirmed and signed in.
    const confirmed = await confirm(tokenOf(mails[0]!), 'een-lang-wachtwoord')
    const session = await (await get('/get-session', { cookie: cookiesOf(new Response(null, { headers: confirmed.headers })) })).json() as { user: { email: string, emailVerified: boolean } }
    expect(session.user).toMatchObject({ email: 'ann@example.org', emailVerified: true })
    const [ann] = await test.db.select().from(tables.accounts).where(eq(tables.accounts.email, 'ann@example.org'))
    const [entry] = await test.db.select().from(tables.auditLog).where(and(eq(tables.auditLog.action, 'accounts.confirm'), eq(tables.auditLog.targetId, ann!.id)))
    expect(entry).toMatchObject({ summary: 'An account confirmed their address with the link and their password', via: 'api', actorId: null })
    expect(JSON.stringify(entry)).not.toContain('ann@example.org')

    const signedIn = await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    expect(signedIn.ok).toBe(true)
    expect(cookiesOf(signedIn)).toMatch(/^shade_account\.session_token=/)
    // Signing in proved the address: its contact is confirmed and linked to the account (decision 0053 point 6.3).
    const [contact] = await test.db.select().from(tables.contacts).where(eq(tables.contacts.email, 'ann@example.org'))
    expect(contact).toMatchObject({ accountId: ann!.id })
    expect(contact!.confirmedAt).not.toBeNull()
    // A spent link still only signs in with the password.
    await expect(confirm(tokenOf(mails[0]!), 'een-ander-wachtwoord')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect((await confirm(tokenOf(mails[0]!), 'een-lang-wachtwoord')).headers.getSetCookie()).not.toEqual([])
  })

  it('refuses a sign-up past the accounts limit with its key, and keeps every account (decision 0002 point 17)', async () => {
    setLimits({ accounts: 1 })
    try {
      expect((await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })).ok).toBe(true)
      const refused = await post('/sign-up/email', { name: 'Bob', email: 'bob@example.org', password: 'een-lang-wachtwoord' })
      expect(refused.status).toBe(409)
      expect(await refused.json()).toMatchObject({ code: 'LIMIT_USERS', key: 'limits.errors.accounts' })
      expect(await test.db.select({ email: tables.accounts.email }).from(tables.accounts)).toEqual([{ email: 'ann@example.org' }])
    } finally {
      setLimits()
    }
  })

  it('lets only one of two sign-ups at the same time take the last room under the accounts limit (decision 0002 point 17)', async () => {
    setLimits({ accounts: 1 })
    try {
      // Both sign-ups pass their first check together: held at the limit's lock until both wait there.
      let release!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      const holding = test.db.transaction(async (tx) => {
        await advisoryLock(tx, 'limits:accounts')
        await held
      })
      const signUps = ['ann', 'bob'].map(name => post('/sign-up/email', { name, email: `${name}@example.org`, password: 'een-lang-wachtwoord' }))
      const waiting = async () => Number((await test.db.execute<{ count: string }>(sql`select count(*)::text as count from pg_locks
        where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`))[0]!.count)
      for (let tries = 0; await waiting() < 2; tries++) {
        if (tries > 200) throw new Error('The sign-ups never reached the lock')
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      release()
      await holding
      const answers = await Promise.all(signUps)
      expect(answers.map(answer => answer.status).sort()).toEqual([200, 409])
      expect(await answers.find(answer => answer.status === 409)!.json()).toMatchObject({ key: 'limits.errors.accounts' })
      expect(await test.db.$count(tables.accounts)).toBe(1)
      // Only the one that stayed got a confirmation email.
      expect(mails.map(mail => mail.kind)).toEqual(['verify'])
    } finally {
      setLimits()
    }
  })

  it('never confirms through Better Auth’s own link, however it is reached (decision 0006)', async () => {
    await post('/sign-up/email', { name: 'Not Ann', email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })
    const token = tokenOf(mails[0]!)
    // A mail scanner opening the link, in any spelling: nothing is confirmed and no session is made.
    for (const path of [verifyLink(token), `/verify-email/?token=${token}`, `//verify-email?token=${token}`]) {
      const opened = await get(path)
      expect(opened.status, path).not.toBe(302)
      expect(opened.headers.getSetCookie(), path).toEqual([])
    }
    // Even reaching Better Auth's endpoint with a request (were the path switched back on) is refused.
    const reached = await (await auth()).api.verifyEmail({ query: { token }, request: new Request(`${API}/api/v1/account/auth${verifyLink(token)}`), asResponse: true })
    expect(reached.status).toBe(403)
    expect(await verified('ann@example.org')).toBe(false)
    expect(await test.db.$count(tables.accountSessions)).toBe(0)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })).status).toBe(403)
  })

  it('refuses a token it did not sign, or no token at all', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    const other = accountBetterAuth({ db: test.db, secret: 'another-secret-that-is-long-enough-too', baseURL: API, siteOrigin: async () => SITE, sendMail: async mail => void mails.push(mail) })
    await other.api.sendVerificationEmail({ body: { email: 'ann@example.org', callbackURL: `${SITE}/account` } })
    await expect(confirm(tokenOf(mails.at(-1)!), 'een-lang-wachtwoord')).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(confirm('not.a.token', 'een-lang-wachtwoord')).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await verified('ann@example.org')).toBe(false)
  })

  it('confirms only the account a link was sent to, not a later one with the same address (Better Auth 1.7.16)', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    const first = tokenOf(mails[0]!)
    // The account is gone, and one is made again with the same address and even the same password.
    await test.db.delete(tables.accounts)
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    // The first account's link is no longer a link for this address: refused as one, not as a wrong password.
    await expect(confirm(first, 'een-lang-wachtwoord')).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await verified('ann@example.org')).toBe(false)
    expect(await test.db.$count(tables.accountSessions)).toBe(0)
    // The new account's own link confirms it.
    expect(tokenOf(mails[1]!)).not.toBe(first)
    expect((await confirm(tokenOf(mails[1]!), 'een-lang-wachtwoord')).headers.getSetCookie()).not.toEqual([])
    expect(await verified('ann@example.org')).toBe(true)
  })

  it('lets accounts delete their own account, audited; a stale session needs the password', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await confirm(tokenOf(mails[0]!), 'een-lang-wachtwoord')
    const cookie = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' }))

    // What a plugin keeps for her (kv's forAccount) goes with her account.
    const [ann] = await test.db.select().from(tables.accounts)
    await test.db.insert(tables.pluginKvData).values([{ plugin: 'shop', key: `${ann!.id}cart`, accountId: ann!.id, value: ['mug'] }, { plugin: 'shop', key: 'stock', value: 3 }])
    // A session signed in two hours ago is not fresh: deleting needs the password then.
    await test.db.update(tables.accountSessions).set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
    expect((await post('/delete-user', {}, { cookie })).ok).toBe(false)
    expect(await test.db.$count(tables.accounts)).toBe(1)
    expect((await post('/delete-user', { password: 'een-lang-wachtwoord' }, { cookie })).ok).toBe(true)
    expect(await test.db.$count(tables.accounts)).toBe(0)
    expect((await test.db.select().from(tables.pluginKvData)).map(row => row.key)).toEqual(['stock'])
    await test.db.delete(tables.pluginKvData)

    const [entry] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'accounts.delete'))
    expect(entry).toMatchObject({ summary: 'An account deleted their own account', via: 'api', actorId: null })
    expect(JSON.stringify(entry)).not.toContain('ann@example.org')
  })

  it('keeps the account when what is kept by its id cannot be erased, so nothing is left behind unfindable (review F2)', async () => {
    let failing = true
    registerAccountData({ key: 'test.account-data', label: 'x', find: async () => [], erase: async () => {
      if (failing) throw new Error('The erase failed')
      return 0
    } })
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await confirm(tokenOf(mails[0]!), 'een-lang-wachtwoord')
    const cookie = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' }))
    const [ann] = await test.db.select().from(tables.accounts)
    await test.db.insert(tables.pluginKvData).values({ plugin: 'shop', key: `${ann!.id}cart`, accountId: ann!.id, value: ['mug'] })
    // The erase fails: the account stays, so asking again (or an admin's erase by address) still finds it all.
    expect((await post('/delete-user', { password: 'een-lang-wachtwoord' }, { cookie })).ok).toBe(false)
    expect(await test.db.$count(tables.accounts)).toBe(1)
    failing = false
    // Nothing else went either: she is still signed in, and asks again.
    expect((await post('/delete-user', { password: 'een-lang-wachtwoord' }, { cookie })).ok).toBe(true)
    expect(await test.db.$count(tables.accounts)).toBe(0)
    expect(await test.db.$count(tables.pluginKvData)).toBe(0)
  })

  it('resets a forgotten password by email', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await test.db.update(tables.accountLogins).set({ emailVerified: true })
    expect((await post('/request-password-reset', { email: 'ann@example.org', redirectTo: `${SITE}/account` })).ok).toBe(true)
    const reset = mails.find(mail => mail.kind === 'reset')!
    // The link is the site's account page with the token in the fragment only: a browser never sends a fragment, so
    // no proxy's log or analytics keeps it (decision 0006). Never Better Auth's GET, which redirects with `?token=`.
    const link = new URL(reset.url)
    expect(`${link.origin}${link.pathname}${link.search}`).toBe(`${SITE}/account`)
    expect([...new URLSearchParams(link.hash.slice(1)).keys()]).toEqual(['reset'])
    const token = resetTokenOf(reset)
    expect(reset.url).not.toContain('/api/v1/account/auth')
    // Better Auth's own redirect, with the token in any spelling, answers 404 and sends no token anywhere.
    for (const path of [`/reset-password/${token}?callbackURL=${encodeURIComponent(`${SITE}/account`)}`, `/reset-password/${token}/?callbackURL=%2F`]) {
      const opened = await get(path)
      expect(opened.status, path).toBe(404)
      expect(opened.headers.get('location'), path).toBeNull()
    }
    // The site's page posts the token (in the body) with the new password.
    expect((await post('/reset-password', { token, newPassword: 'een-nieuw-wachtwoord' })).ok).toBe(true)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-nieuw-wachtwoord' })).ok).toBe(true)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })).ok).toBe(false)
  })

  /** Asks for a reset link and chooses a new password with it, as the account page does. */
  async function reset(email: string, password: string) {
    mails = []
    await post('/request-password-reset', { email, redirectTo: `${SITE}/account` })
    return post('/reset-password', { token: resetTokenOf(mails.find(mail => mail.kind === 'reset')!), newPassword: password })
  }

  it('gives the address to its owner when someone signed up with it first (pre-account hijacking, decision 0006)', async () => {
    // Someone signs up with Ann's address and a password of their own, before she does.
    await post('/sign-up/email', { name: 'Not Ann', email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })).status).toBe(403)
    // The confirmation email reaches Ann. Opening its link (or her mail scanner doing so) confirms nothing, and she
    // doesn't know the password it was created with.
    const token = tokenOf(mails[0]!)
    await get(verifyLink(token))
    await expect(confirm(token, 'anns-gok-naar-het-wachtwoord')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })).status).toBe(403)

    // Signing up herself (SHADE's sign-up, `signUpAccount`) gets the generic answer, and a link in her inbox to choose a
    // password.
    mails = []
    await signUpAccount(await auth(), { name: 'Ann', email: 'ann@example.org', password: 'anns-eigen-wachtwoord', back: `${SITE}/en/account` }, new Headers({ origin: SITE }), SITE)
    expect(mails).toMatchObject([{ kind: 'exists', to: 'ann@example.org' }])
    // To the page she signed up on, in its language, the token in the fragment.
    expect(mails[0]!.url).toBe(`${SITE}/en/account#reset=${resetTokenOf(mails[0]!)}`)
    expect(linkLanguage(mails[0]!.url, { default: 'nl', others: [{ code: 'en' }] })).toBe('en')

    // She chooses a password: that confirms the address, and the stranger's password is gone.
    expect((await reset('ann@example.org', 'anns-eigen-wachtwoord')).ok).toBe(true)
    expect(await verified('ann@example.org')).toBe(true)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'anns-eigen-wachtwoord' })).status).toBe(200)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })).ok).toBe(false)
    // The old confirmation link no longer helps the stranger either.
    await expect(confirm(token, 'het-wachtwoord-van-een-ander')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const [ann] = await test.db.select().from(tables.accounts).where(eq(tables.accounts.email, 'ann@example.org'))
    const audit = await test.db.select().from(tables.auditLog).where(and(eq(tables.auditLog.action, 'accounts.confirm'), eq(tables.auditLog.targetId, ann!.id)))
    expect(audit).toMatchObject([{ summary: 'An account confirmed their address by choosing a new password', via: 'api', actorId: null }])
  })

  it('ends every session when the password is reset, so nobody keeps a way in (decision 0006)', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await confirm(tokenOf(mails[0]!), 'een-lang-wachtwoord')
    // Signed in twice: on her own computer, and on one that someone else now holds.
    const first = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' }))
    const second = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' }))
    expect((await reset('ann@example.org', 'een-nieuw-wachtwoord')).ok).toBe(true)

    const sessionOf = async (cookie: string) => await (await get('/get-session', { cookie })).json() as unknown
    expect(await sessionOf(first)).toBeNull()
    expect(await sessionOf(second)).toBeNull()
    expect(await test.db.$count(tables.accountSessions)).toBe(0)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })).ok).toBe(false)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-nieuw-wachtwoord' })).ok).toBe(true)
  })

  it('keeps accounts out of the admin: an editor session is not an account session, and the other way round', async () => {
    await post('/sign-up/email', { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await test.db.update(tables.accountLogins).set({ emailVerified: true })
    const visitor = cookiesOf(await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' }))
    const editors = teamBetterAuth({ db: test.db, secret: SECRET, baseURL: API })
    expect(await editors.api.getSession({ headers: new Headers({ cookie: visitor }) })).toBeNull()
    // Even an account token under the editors' cookie name does not verify (other key, other table).
    const forged = visitor.replace('shade_account.session_token', 'shade.session_token')
    expect(await editors.api.getSession({ headers: new Headers({ cookie: forged }) })).toBeNull()
  })

  it('is switched on by admins once email works; admins list and delete accounts', async () => {
    expect(await isAccountsOn(test.db)).toBe(false)
    await expect(updateAccountSettings(ctx(), { enabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })
    await updateEmailSettings(ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
    await expect(updateAccountSettings(ctx('editor'), { enabled: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await updateAccountSettings(ctx(), { enabled: true })).toEqual({ enabled: true, createOrganisations: false, emailReady: true })
    expect((await getAccountSettings(ctx())).enabled).toBe(true)

    await post('/sign-up/email', { name: 'Ann de Vries', email: 'ann@example.org', password: 'een-lang-wachtwoord' })
    await post('/sign-up/email', { name: 'Bob', email: 'bob@example.org', password: 'een-lang-wachtwoord' })
    expect((await listAccounts(ctx(), { search: 'vries' })).items).toMatchObject([{ name: 'Ann de Vries', emailVerified: false }])
    const bob = (await listAccounts(ctx(), { search: 'bob' })).items[0]!
    await deleteAccount(ctx(), bob.id)
    expect((await listAccounts(ctx(), {})).total).toBe(1)
    await expect(deleteAccount(ctx(), bob.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('switches accounts on and unconfigures email one at a time: never accounts on without email (decision 0010)', async () => {
    const email = (host: string) => updateEmailSettings(ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host, port: 587, secure: false, username: '' } })
    await email('smtp.voorbeeld.test')
    await updateAccountSettings(ctx(), { enabled: false })
    // The accounts' row is held, so switching them on stops just before it writes; meanwhile email is unconfigured.
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let locked!: () => void
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve
    })
    const holding = test.db.transaction(async (tx) => {
      await tx.select().from(tables.providerSettings).where(eq(tables.providerSettings.name, 'accounts')).for('update')
      locked()
      await held
    })
    await isLocked
    const waiting = async () => Number((await test.db.execute<{ count: string }>(sql`select count(*)::text as count from pg_locks
      join pg_stat_activity on pg_stat_activity.pid = pg_locks.pid where not granted and datname = current_database()`))[0]!.count)
    const until = async (done: () => Promise<boolean>) => {
      for (let tries = 0; !await done(); tries++) {
        if (tries > 200) throw new Error('Never got there')
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }
    const accountsOn = updateAccountSettings(ctx(), { enabled: true })
    await until(async () => await waiting() >= 1)
    let emailDone = false
    const emailOff = email('').finally(() => {
      emailDone = true
    })
    // Without the provider lock the email save goes through here; with it, it waits for the accounts' switch.
    await until(async () => emailDone || await waiting() >= 2)
    release()
    await holding
    const [on, off] = await Promise.allSettled([accountsOn, emailOff])
    expect(on.status).toBe('fulfilled')
    expect(off).toMatchObject({ status: 'rejected', reason: { code: 'CONFLICT', key: 'email.errors.neededByAccounts' } })
    expect(await getAccountSettings(ctx())).toEqual({ enabled: true, createOrganisations: false, emailReady: true })
  })

  it('lets admins help an account: resend the confirmation, send a link to choose a password, correct the name, sign them out', async () => {
    await post('/sign-up/email', { name: 'Ann de Vris', email: 'ann@example.org', password: 'een-lang-wachtwoord', callbackURL: `${SITE}/account` })
    const ann = (await listAccounts(ctx(), {})).items[0]!
    expect(ann).toMatchObject({ emailVerified: false, sessions: 0 })

    // The email never arrived: send it again (the route passes Better Auth's sender in).
    const sent: string[] = []
    await resendAccountConfirmation(ctx(), ann.id, async email => void sent.push(email))
    expect(sent).toEqual(['ann@example.org'])
    await expect(resendAccountConfirmation(ctx('editor'), ann.id, async () => {})).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // An admin never confirms an address by hand (decision 0006): that would confirm whatever password the account
    // has, whoever chose it. The typo in the name is corrected; the address stays unconfirmed.
    await expect(updateAccount(ctx(), ann.id, { emailVerified: true } as never)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(updateAccount(ctx(), ann.id, { name: 'Ann de Vries', emailVerified: true } as never)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await updateAccount(ctx(), ann.id, { name: 'Ann de Vries' })).toMatchObject({ name: 'Ann de Vries', emailVerified: false })

    // Instead the account gets a link to choose a password (the route passes Better Auth's reset sender in): once
    // used, it confirms the address and ends every session.
    const links: string[] = []
    await sendAccountPasswordLink(ctx(), ann.id, async email => void links.push(email))
    expect(links).toEqual(['ann@example.org'])
    await expect(sendAccountPasswordLink(ctx('editor'), ann.id, async () => {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sendAccountPasswordLink(ctx(), '00000000-0000-4000-8000-000000000000', async () => {})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await listAccounts(ctx(), {})).items[0]!.emailVerified).toBe(false)

    // Signed in on a shared computer: end every session.
    await test.db.update(tables.accountLogins).set({ emailVerified: true })
    await expect(resendAccountConfirmation(ctx(), ann.id, async () => {})).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'een-lang-wachtwoord' })).ok).toBe(true)
    expect((await listAccounts(ctx(), {})).items[0]!.sessions).toBe(1)
    expect(await signOutAccount(ctx(), ann.id)).toEqual({ ended: 1 })
    expect((await listAccounts(ctx(), {})).items[0]!.sessions).toBe(0)

    const audit = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.targetId, ann.id))
    expect(audit.map(entry => entry.action).sort()).toEqual(['accounts.confirmation', 'accounts.password-link', 'accounts.sign-out', 'accounts.update'])
    expect(audit.find(entry => entry.action === 'accounts.password-link')).toMatchObject({ summary: 'Sent an account a link to choose a password', via: 'admin' })
    expect(JSON.stringify(audit)).not.toContain('ann@example.org')
  })

  it('sends the password link as a reset email that confirms the address once used', async () => {
    await post('/sign-up/email', { name: 'Not Ann', email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })
    const ann = (await listAccounts(ctx(), {})).items[0]!
    mails = []
    // As the route sends it: Better Auth's reset link, back to the site's account page.
    await sendAccountPasswordLink(ctx(), ann.id, async email => void await (await auth()).api.requestPasswordReset({ body: { email, redirectTo: `${SITE}/account` } }))
    expect(mails).toMatchObject([{ kind: 'reset', to: 'ann@example.org' }])
    // The site's account page, the token only in the fragment.
    const token = resetTokenOf(mails[0]!)
    expect(mails[0]!.url).toBe(`${SITE}/account#reset=${token}`)
    expect((await post('/reset-password', { token, newPassword: 'anns-eigen-wachtwoord' })).ok).toBe(true)
    expect(await verified('ann@example.org')).toBe(true)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'het-wachtwoord-van-een-ander' })).ok).toBe(false)
    expect((await post('/sign-in/email', { email: 'ann@example.org', password: 'anns-eigen-wachtwoord' })).ok).toBe(true)
  })
})

describe('account emails', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  const ctx = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    mail: { send: async message => void sent.push(message) }
  })

  it('sends the wording an admin edited in the language of the page, else the default (decision 0010 point 30)', async () => {
    sent = []
    await updateEmailSettings(ctx(), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } })
    await test.db.insert(tables.settings).values({ id: 1, values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } })
    await test.db.insert(tables.emailTemplates).values([
      { template: 'accounts.confirm', language: 'nl', subject: 'Welkom bij {siteName}', body: 'Hoi {name}, bevestig: {link}' },
      { template: 'accounts.account-exists', language: 'nl', subject: 'Al een account', body: 'Kies een wachtwoord: {link}' },
      { template: 'accounts.password-reset', language: 'en', subject: 'Reset for {name}', body: 'Choose one: {link}' }
    ])
    await sendAccountMail(ctx(), { kind: 'verify', to: 'ann@example.org', name: 'Ann', url: `${SITE}/account#confirm=x` })
    await sendAccountMail(ctx(), { kind: 'verify', to: 'ann@example.org', name: 'Ann', url: `${SITE}/en/account#confirm=x` })
    await sendAccountMail(ctx(), { kind: 'exists', to: 'ann@example.org', name: 'Ann', url: `${SITE}/account#reset=y` })
    await sendAccountMail(ctx(), { kind: 'reset', to: 'ann@example.org', name: 'Ann', url: `${SITE}/en/account#reset=z` })
    await sendAccountMail(ctx(), { kind: 'reset', to: 'ann@example.org', name: 'Ann', url: `${SITE}/account#reset=z` })
    expect(sent.map(message => [message.subject, message.text.split('\n')[0]])).toEqual([
      ['Welkom bij Voorbeeld', `Hoi Ann, bevestig: ${SITE}/account#confirm=x`],
      ['Confirm your email address for Voorbeeld', 'Dear Ann,'],
      ['Al een account', `Kies een wachtwoord: ${SITE}/account#reset=y`],
      ['Reset for Ann', `Choose one: ${SITE}/en/account#reset=z`],
      ['Nieuw wachtwoord voor Voorbeeld', 'Beste Ann,']
    ])
  })
})

describe('linkLanguage', () => {
  const languages = { default: 'nl', others: [{ code: 'en' }] }
  it('writes account emails in the language of the page they came from', () => {
    expect(linkLanguage('https://www.example.org/api/v1/account/auth/verify-email?token=x&callbackURL=https%3A%2F%2Fwww.example.org%2Fen%2Faccount', languages)).toBe('en')
    expect(linkLanguage('https://www.example.org/api/v1/account/auth/verify-email?token=x&callbackURL=https%3A%2F%2Fwww.example.org%2Faccount', languages)).toBe('nl')
    expect(linkLanguage('https://www.example.org/api/v1/account/auth/reset-password/x?callbackURL=%2Fde%2Faccount', languages)).toBe('nl')
    expect(linkLanguage('not a url', languages)).toBe('nl')
    // A confirmation link is the account page itself (decision 0006).
    expect(linkLanguage('https://www.example.org/en/account#confirm=x', languages)).toBe('en')
    expect(linkLanguage('https://www.example.org/account#confirm=x', languages)).toBe('nl')
    // So is a reset link.
    expect(linkLanguage('https://www.example.org/en/account#reset=x', languages)).toBe('en')
    expect(linkLanguage('https://www.example.org/account#reset=x', languages)).toBe('nl')
    expect(linkLanguage('https://www.example.org/en/account#other=x', languages)).toBe('nl')
  })
})

describe('the confirmation link', () => {
  const SITE_URL = 'https://www.example.org'
  const link = (back: string) => `https://admin.example.org/api/v1/account/auth/verify-email?token=x&callbackURL=${encodeURIComponent(back)}`
  it('leads to the account page the account came from, on the site only, with the token in the fragment', () => {
    expect(confirmationLink(link('https://www.example.org/en/account'), 'a.b.c', SITE_URL)).toBe('https://www.example.org/en/account#confirm=a.b.c')
    expect(confirmationLink(link('/en/account?x=1#top'), 'a.b.c', SITE_URL)).toBe('https://www.example.org/en/account#confirm=a.b.c')
    // Better Auth's default (`/`), another origin or no link at all: the site's own account page.
    expect(confirmationLink(link('/'), 't', SITE_URL)).toBe('https://www.example.org/account#confirm=t')
    expect(confirmationLink(link('https://evil.example/account'), 't', SITE_URL)).toBe('https://www.example.org/account#confirm=t')
    expect(confirmationLink('not a url', 't', SITE_URL)).toBe('https://www.example.org/account#confirm=t')
    expect(accountPage('//evil.example/account', SITE_URL)).toBe('https://www.example.org/account')
  })
})

describe('the reset link', () => {
  const SITE_URL = 'https://www.example.org'
  const link = (back: string) => `https://admin.example.org/api/v1/account/auth/reset-password/tok?callbackURL=${encodeURIComponent(back)}`
  it('leads to the account page the account came from, on the site only, with the token in the fragment (decision 0006)', () => {
    expect(resetLink(link('https://www.example.org/en/account'), 'tok', SITE_URL)).toBe('https://www.example.org/en/account#reset=tok')
    expect(resetLink(link('https://www.example.org/en/account?token=old#top'), 'tok', SITE_URL)).toBe('https://www.example.org/en/account#reset=tok')
    expect(resetLink(link('https://evil.example/account'), 'tok', SITE_URL)).toBe('https://www.example.org/account#reset=tok')
    expect(resetLink('not a url', 'tok', SITE_URL)).toBe('https://www.example.org/account#reset=tok')
  })
})
