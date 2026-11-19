/**
 * Where the site's server asks who the visitor is: the account API's session route (decision 0011), at `SHADE_ACCOUNT_URL`
 * when the deployment is split (decision 0006), else at `SHADE_API_URL`.
 */
export function accountSessionUrl(env: { SHADE_API_URL: string, SHADE_ACCOUNT_URL?: string }): string {
  return `${(env.SHADE_ACCOUNT_URL || env.SHADE_API_URL).replace(/\/+$/, '')}/api/v1/account/session`
}

/** Where the site's server asks who the visitor is: its environment's `SHADE_API_URL` and `SHADE_ACCOUNT_URL`. */
export interface AccountApi {
  SHADE_API_URL: string
  SHADE_ACCOUNT_URL?: string
}

/** How long the session lookup may take before the island renders as signed out. */
const SESSION_TIMEOUT_MS = 3000

/** The visitor fields a deferred server island may read (editor plan rule 2: an allow-listed projection). */
export const VISITOR_FIELDS = ['name', 'email'] as const

/**
 * SHADE's own cookies in a site request's Cookie header (`shade_account.*`, `__Secure-shade_account.*` over https), as one
 * header: the site's other cookies are none of SHADE's business. Empty when there are none.
 */
function accountCookies(cookie: string): string {
  return cookie.split(';').map(part => part.trim()).filter((part) => {
    const name = part.slice(0, part.indexOf('='))
    return name.startsWith('shade_account.') || name.startsWith('__Secure-shade_account.')
  }).join('; ')
}

/**
 * The user's projection for a server island: the allowed fields it reads (`fields`; `*` for all of
 * `VISITOR_FIELDS`), or null when nobody is signed in or the API can't say (within 3 seconds).
 */
export async function visitorProjection(api: AccountApi, cookie: string, fields: readonly string[], fetcher: typeof fetch = fetch): Promise<Record<string, string> | null> {
  const own = accountCookies(cookie)
  if (!own) return null
  try {
    const response = await fetcher(accountSessionUrl(api), { headers: { cookie: own }, signal: AbortSignal.timeout(SESSION_TIMEOUT_MS) })
    const session = response.ok ? await response.json() as { account?: Record<string, unknown> } | null : null
    const user = session?.account
    if (!user || typeof user !== 'object') return null
    const wanted = fields.includes('*') ? VISITOR_FIELDS : VISITOR_FIELDS.filter(field => fields.includes(field))
    return Object.fromEntries(wanted.flatMap(field => (typeof user[field] === 'string' ? [[field, user[field] as string]] : [])))
  } catch {
    // The API is away or too slow: render as signed out rather than not at all.
    return null
  }
}
