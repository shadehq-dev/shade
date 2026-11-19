import type { AccountStatus, AccountStep } from '@shadestack/tree'

/*
 * The account action in the browser (decision 0006): SHADE's own account routes, on a fixed list. The tree never sees
 * a password or a token: a step reads its form's fields itself, and an email link's token (`#confirm=`, `#reset=`) is
 * read once, taken off the address bar and used only by its step. The tree learns how a step went and who is signed in.
 */

/** Who is signed in, as an `account` state holds it. */
export interface SignedInAccount {
  name: string
  email: string
}

/** How a step went, and who is signed in after it (`undefined`: unchanged). */
export interface AccountAnswer {
  status: Exclude<AccountStatus, 'sending'>
  account?: SignedInAccount | null
}

/** The fields each step's form sends: `@shadestack/tree`'s `ACCOUNT_FIELDS` (its schemas stay out of the browser). */
export const ACCOUNT_FORM_FIELDS: Readonly<Partial<Record<AccountStep, readonly string[]>>> = {
  signIn: ['email', 'password'],
  signUp: ['fullName', 'email', 'password'],
  forgotPassword: ['email'],
  resetPassword: ['password'],
  confirm: ['password'],
  deleteAccount: ['password']
}

/** The email link the page was opened from: its kind and token. */
type AccountLink = { kind: 'confirm' | 'reset', token: string }

let link: AccountLink | null | undefined

/**
 * The email link the page was opened from, read once: `#confirm=` or `#reset=`. Taken off the address bar at once (the
 * query stays: a `?token=` there is the page's own, a preview's for one): the token stays only here, in memory.
 */
export function accountLink(): AccountLink | null {
  if (link !== undefined) return link
  link = null
  const location = globalThis.location
  if (!location) return link
  const fragment = new URLSearchParams(location.hash.slice(1))
  const confirm = fragment.get('confirm')
  const reset = fragment.get('reset')
  if (confirm) link = { kind: 'confirm', token: confirm }
  else if (reset) link = { kind: 'reset', token: reset }
  if (link) globalThis.history?.replaceState(null, '', `${location.pathname}${location.search}`)
  return link
}

/** Forgets the link, as when the page opens again (tests). */
export function forgetAccountLink(): void {
  link = undefined
}

/** Who a session says is signed in: name and email only, or nobody. */
function accountOf(session: unknown): SignedInAccount | null {
  const account = session && typeof session === 'object' ? (session as { account?: unknown }).account : null
  if (!account || typeof account !== 'object') return null
  const { name, email } = account as { name?: unknown, email?: unknown }
  return { name: typeof name === 'string' ? name : '', email: typeof email === 'string' ? email : '' }
}

/** The key of SHADE's error in an answer (`accounts.errors.notConfirmed`), or ''. */
async function keyOf(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: { key?: unknown } } | null
  return typeof body?.error?.key === 'string' ? body.error.key : ''
}

/** Accounts switched off (404), too many tries (429). */
const shared = (response: Response): AccountAnswer | null =>
  response.status === 404 ? { status: 'unavailable' } : response.status === 429 ? { status: 'tooMany' } : null

/** Saves the visitor's data as a file in their browser. */
function saveFile(name: string, data: unknown): void {
  const document = globalThis.document
  if (!document) return
  const file = document.createElement('a')
  file.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  file.download = name
  file.click()
  setTimeout(() => URL.revokeObjectURL(file.href), 1000)
}

/**
 * Runs one step against SHADE's account API at `base`, with the visitor's cookie. `fields` are the step's form fields
 * only. Emails link back to this page: a confirmation to where they signed up, a reset to where they asked.
 */
export async function accountStep(base: string, step: AccountStep, fields: Readonly<Record<string, string>>): Promise<AccountAnswer> {
  const api = `${base}/api/v1/account`
  const call = (path: string, body?: Record<string, string>) => fetch(`${api}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
  const here = globalThis.location ? `${globalThis.location.origin}${globalThis.location.pathname.replace(/\/$/, '')}` : ''
  const session = async (): Promise<AccountAnswer> => {
    const response = await call('/session')
    if (response.status === 404) return { status: 'unavailable', account: null }
    if (!response.ok) return { status: 'failed' }
    const account = accountOf(await response.json().catch(() => null))
    return account ? { status: 'signedIn', account } : { status: 'signedOut', account: null }
  }
  try {
    switch (step) {
      case 'session': {
        // Opened from an email's link: say which, for the confirm or reset view.
        const opened = accountLink()
        if (opened) return { status: opened.kind === 'confirm' ? 'confirmLink' : 'resetLink' }
        return await session()
      }
      case 'signIn': {
        const response = await call('/sign-in', { email: fields.email ?? '', password: fields.password ?? '' })
        if (response.ok) return await session()
        return shared(response) ?? { status: await keyOf(response) === 'accounts.errors.notConfirmed' ? 'notConfirmed' : 'wrong' }
      }
      case 'signUp': {
        // The same answer whether the address has an account or not: its owner gets a link to choose a password.
        const response = await call('/sign-up', { name: fields.fullName ?? '', email: fields.email ?? '', password: fields.password ?? '', back: here })
        if (response.ok) return { status: 'checkEmail' }
        return shared(response) ?? { status: await keyOf(response) === 'accounts.errors.passwordLength' ? 'tooShort' : 'failed' }
      }
      case 'signOut': {
        const response = await call('/sign-out', {})
        return response.ok ? { status: 'signedOut', account: null } : shared(response) ?? { status: 'failed' }
      }
      case 'forgotPassword': {
        // The same answer whether the address has an account or not.
        const response = await call('/password-reset', { email: fields.email ?? '', back: here })
        return shared(response) ?? { status: 'linkSent' }
      }
      case 'resetPassword': {
        const opened = accountLink()
        if (opened?.kind !== 'reset') return { status: 'linkExpired' }
        const response = await call('/password-reset/confirm', { token: opened.token, password: fields.password ?? '' })
        if (response.ok) {
          link = null
          return { status: 'passwordChanged' }
        }
        return shared(response) ?? { status: 'linkExpired' }
      }
      case 'confirm': {
        // The link's token with the sign-up password: opening the link alone confirms nothing.
        const opened = accountLink()
        if (opened?.kind !== 'confirm') return { status: 'linkExpired' }
        const response = await call('/confirm', { token: opened.token, password: fields.password ?? '' })
        if (response.ok) {
          link = null
          const after = await session()
          return { status: 'confirmed', ...(after.account !== undefined ? { account: after.account } : {}) }
        }
        if (response.status === 401) return { status: 'wrong' }
        return shared(response) ?? { status: 'linkExpired' }
      }
      case 'deleteAccount': {
        const response = await call('/delete', { password: fields.password ?? '' })
        if (response.ok) return { status: 'deleted', account: null }
        return shared(response) ?? { status: 'wrong' }
      }
      case 'downloadData': {
        // Their own data (GDPR articles 15 and 20), as a file.
        const response = await call('/data')
        if (!response.ok) return shared(response) ?? { status: 'failed' }
        saveFile('my-data.json', await response.json())
        return { status: 'downloaded' }
      }
    }
  } catch {
    return { status: 'failed' }
  }
  return { status: 'failed' }
}
