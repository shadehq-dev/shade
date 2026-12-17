import type { Database } from '../../../../kernel/db/index.ts'

// The accounts' Better Auth settings and the links in its emails: read by its instance (auth.ts) and, through
// auth-loader.ts, by everything else.

/** How long an account stays signed in without activity. */
export const ACCOUNT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

/**
 * Better Auth's own base path for accounts: its links are built on it (SHADE reads only their token and `callbackURL`),
 * but nothing is served there: the account API's sign-in routes are SHADE's (routes/account.ts).
 */
export const ACCOUNT_AUTH_PATH = '/api/v1/account/auth'

/** How long an account's password may be. */
export const ACCOUNT_PASSWORD_MIN = 10
export const ACCOUNT_PASSWORD_MAX = 256

export interface AccountMail {
  /**
   * `verify`: confirm the address (the link leads to the site's account page, which asks for the password); `reset`:
   * choose a new password; `exists`: someone signed up with an address that has an account already, so its owner gets
   * a link to choose a password instead (decision 0010).
   */
  kind: 'verify' | 'reset' | 'exists'
  to: string
  name: string
  /**
   * The link to follow: the site's account page with the token in the fragment, `#confirm=` or `#reset=`
   * (`confirmationLink`, `resetLink`), so it reaches no server's log.
   */
  url: string
}

export interface AccountAuthOptions {
  db: Database
  /** APP_SECRET; the account instance derives its own key from it, so its cookies never verify as an editor's. */
  secret: string
  /** Where accounts reach the account routes (SHADE_ACCOUNT_URL): email links point here, and the cookie belongs to it. */
  baseURL: string
  /**
   * The domain the cookie is set for instead (SHADE_ACCOUNT_COOKIE_DOMAIN), so its subdomains get it too (the site's
   * island route on the instance, plan FK1); unset: `baseURL`'s host only.
   */
  cookieDomain?: string
  /** The site's origin (the Site URL setting): only it may call these endpoints. */
  siteOrigin: () => Promise<string>
  /** Sends a confirmation or reset email. Failures are the sender's to log. */
  sendMail: (mail: AccountMail) => Promise<void>
}

/** How recent an account's sign-in must be to delete their account without the password. */
export const ACCOUNT_FRESH_SECONDS = 60 * 60

/** Better Auth's redirect from a reset link to the site, with the token in the query string: refused (`hooks.before`). */
export const RESET_REDIRECT_PATH = '/reset-password/:token'

/**
 * The site's account page an account link leads to: the page they came from (`callbackURL`, `/en/account`) when it is
 * on the site's origin and not its home page, else the site's `/account`. Never another origin, without query or hash.
 */
export function accountPage(back: string | null, siteOrigin: string): string {
  const site = new URL(siteOrigin)
  let page = urlOrNull(back, site)
  if (!page || page.origin !== site.origin || page.pathname === '/') page = new URL('/account', site)
  page.search = ''
  page.hash = ''
  return page.toString()
}

/** A URL, or null when there is none or it can't be read. */
function urlOrNull(link: string | null, base?: URL): URL | null {
  if (!link) return null
  try {
    return new URL(link, base)
  } catch {
    return null
  }
}

/**
 * The link in the confirmation email (decision 0010): the site's account page (`accountPage`, from the `callbackURL`
 * in Better Auth's own link) with the token in the fragment, `#confirm=<token>`: a browser never sends a fragment, so
 * the token stays out of the site's and proxies' logs and out of analytics. The page reads it, takes it off the
 * address bar, asks for the account's password and posts both to `POST /api/v1/account/confirm`
 * (`confirmAccountAddress`); opening the link changes nothing.
 */
export function confirmationLink(betterAuthLink: string, token: string, siteOrigin: string): string {
  return accountPageWith(betterAuthLink, 'confirm', token, siteOrigin)
}

/**
 * The link in a reset email, also the one an admin sends and the one for a sign-up with an address that has an account
 * (decision 0010): the site's account page (`accountPage`, from the `callbackURL` in Better Auth's own link) with the
 * token in the fragment, `#reset=<token>`, like the confirmation link. Never Better Auth's `GET /reset-password/:token`,
 * whose redirect puts the token in the site's query string, where proxies' logs and analytics keep it: a reset token
 * takes over the account. The page reads it, takes it off the address bar, and posts it with the new password to
 * `POST /api/v1/account/password-reset/confirm` (the token in the body).
 */
export function resetLink(betterAuthLink: string, token: string, siteOrigin: string): string {
  return accountPageWith(betterAuthLink, 'reset', token, siteOrigin)
}

/** The account page a Better Auth link would send back to (`callbackURL`), with `#<key>=<token>`. */
function accountPageWith(betterAuthLink: string, key: 'confirm' | 'reset', token: string, siteOrigin: string): string {
  const page = new URL(accountPage(urlOrNull(betterAuthLink)?.searchParams.get('callbackURL') ?? null, siteOrigin))
  page.hash = new URLSearchParams({ [key]: token }).toString()
  return page.toString()
}
