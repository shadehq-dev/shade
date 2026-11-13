import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountLink, accountStep, forgetAccountLink } from '../src/account.ts'

/*
 * The account action's client (decision 0006, layout plan step 2): SHADE's own account routes on a fixed list, the
 * visitor's cookie, each answer turned into a status, an email link's token read once and taken off the address bar.
 */

const API = 'https://api.example'

/** A `fetch` that answers each path with a status and a body, and keeps what was asked. */
function stubFetch(answers: Record<string, [number, unknown?]>) {
  const asked: { url: string, method: string, body: unknown, credentials: string | undefined }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    asked.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined, credentials: init.credentials })
    const [status, body] = answers[url.slice(`${API}/api/v1/user`.length)] ?? [500]
    return new Response(body === undefined ? null : JSON.stringify(body), { status })
  })
  vi.stubGlobal('fetch', fetch)
  return asked
}

/** A page at `address`, its history kept. */
function openPage(address: string) {
  const url = new URL(address)
  const replaced: string[] = []
  vi.stubGlobal('location', { origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash })
  vi.stubGlobal('history', { replaceState: (_state: unknown, _title: string, to: string) => replaced.push(to) })
  forgetAccountLink()
  return replaced
}

afterEach(() => {
  vi.unstubAllGlobals()
  forgetAccountLink()
})

describe('the account action in the browser', () => {
  it('reads who is signed in, their name and email only, with the visitor\'s cookie', async () => {
    openPage('https://site.example/account')
    const asked = stubFetch({ '/auth/get-session': [200, { user: { name: 'Ann', email: 'ann@example.org', id: 'u1', role: 'x' }, session: { token: 't' } }] })
    expect(await accountStep(API, 'session', {})).toEqual({ status: 'signedIn', user: { name: 'Ann', email: 'ann@example.org' } })
    expect(asked).toEqual([{ url: `${API}/api/v1/user/auth/get-session`, method: 'GET', body: undefined, credentials: 'include' }])
    stubFetch({ '/auth/get-session': [200, null] })
    expect(await accountStep(API, 'session', {})).toEqual({ status: 'signedOut', user: null })
    // Accounts switched off: the user API answers 404.
    stubFetch({ '/auth/get-session': [404] })
    expect(await accountStep(API, 'session', {})).toEqual({ status: 'unavailable', user: null })
  })

  it('takes an email link\'s token off the address bar at once, and gives it only to its own step', async () => {
    const replaced = openPage('https://site.example/en/account?ref=mail#confirm=abc123')
    const asked = stubFetch({ '/account/confirm': [200, {}], '/auth/get-session': [200, { user: { name: 'Ann', email: 'ann@example.org' } }] })
    expect(await accountStep(API, 'session', {})).toEqual({ status: 'confirmLink' })
    expect(replaced).toEqual(['/en/account?ref=mail'])
    // The reset step can't use a confirmation's token.
    expect(await accountStep(API, 'resetPassword', { password: 'a-new-password' })).toEqual({ status: 'linkExpired' })
    expect(asked).toEqual([])
    // Confirming sends the token with the sign-up password, then reads who is signed in; the token is gone after.
    expect(await accountStep(API, 'confirm', { password: 'my-password' })).toEqual({ status: 'confirmed', user: { name: 'Ann', email: 'ann@example.org' } })
    expect(asked[0]).toMatchObject({ url: `${API}/api/v1/user/account/confirm`, method: 'POST', body: { token: 'abc123', password: 'my-password' } })
    expect(accountLink()).toBeNull()
  })

  it('leaves the query alone: a `?token=` or `?error=` is the page\'s own, not an email link (a preview)', async () => {
    const replaced = openPage('https://site.example/preview?token=abc&error=x')
    const asked = stubFetch({ '/auth/get-session': [200, { user: { name: 'Ann', email: 'ann@example.org' } }] })
    expect(await accountStep(API, 'session', {})).toEqual({ status: 'signedIn', user: { name: 'Ann', email: 'ann@example.org' } })
    expect(asked.map(call => call.url)).toEqual([`${API}/api/v1/user/auth/get-session`])
    expect(replaced).toEqual([])
    expect(accountLink()).toBeNull()
  })

  it('turns each refusal into a status a page can show', async () => {
    openPage('https://site.example/account')
    stubFetch({ '/auth/sign-in/email': [403, { code: 'EMAIL_NOT_VERIFIED' }] })
    expect(await accountStep(API, 'signIn', { email: 'a@example.org', password: 'x' })).toEqual({ status: 'notConfirmed' })
    stubFetch({ '/auth/sign-in/email': [401, { code: 'INVALID_EMAIL_OR_PASSWORD' }] })
    expect(await accountStep(API, 'signIn', { email: 'a@example.org', password: 'x' })).toEqual({ status: 'wrong' })
    stubFetch({ '/auth/sign-in/email': [429] })
    expect(await accountStep(API, 'signIn', { email: 'a@example.org', password: 'x' })).toEqual({ status: 'tooMany' })
    stubFetch({ '/auth/sign-up/email': [422, { code: 'USER_ALREADY_EXISTS' }] })
    expect(await accountStep(API, 'signUp', { fullName: 'A', email: 'a@example.org', password: 'x' })).toEqual({ status: 'exists' })
    stubFetch({ '/auth/sign-up/email': [400, { code: 'PASSWORD_TOO_SHORT' }] })
    expect(await accountStep(API, 'signUp', { fullName: 'A', email: 'a@example.org', password: 'x' })).toEqual({ status: 'tooShort' })
    stubFetch({ '/auth/delete-user': [400] })
    expect(await accountStep(API, 'deleteAccount', { password: 'x' })).toEqual({ status: 'wrong' })
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('offline')
    }))
    expect(await accountStep(API, 'signOut', {})).toEqual({ status: 'failed' })
  })

  it('links emails back to this page, and says a reset link was sent whether the address has an account or not', async () => {
    openPage('https://site.example/nl/account/')
    const asked = stubFetch({ '/auth/sign-up/email': [200, {}], '/auth/request-password-reset': [200, {}] })
    expect(await accountStep(API, 'signUp', { fullName: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord' })).toEqual({ status: 'checkEmail' })
    expect(await accountStep(API, 'forgotPassword', { email: 'nobody@example.org' })).toEqual({ status: 'linkSent' })
    expect(asked.map(call => call.body)).toEqual([
      { name: 'Ann', email: 'ann@example.org', password: 'een-lang-wachtwoord', callbackURL: 'https://site.example/nl/account' },
      { email: 'nobody@example.org', redirectTo: 'https://site.example/nl/account' }
    ])
  })

  it('reaches only SHADE\'s own account routes', async () => {
    openPage('https://site.example/account#reset=r1')
    const asked = stubFetch({})
    for (const step of ['session', 'signIn', 'signUp', 'signOut', 'forgotPassword', 'resetPassword', 'confirm', 'deleteAccount', 'downloadData'] as const) {
      await accountStep(API, step, { name: 'A', email: 'a@example.org', password: 'x' })
    }
    expect(new Set(asked.map(call => call.url))).toEqual(new Set([
      '/auth/reset-password', '/auth/sign-in/email', '/auth/sign-up/email', '/auth/sign-out', '/auth/request-password-reset', '/auth/delete-user', '/account/data'
    ].map(path => `${API}/api/v1/user${path}`)))
    expect(asked.every(call => call.credentials === 'include')).toBe(true)
  })
})
