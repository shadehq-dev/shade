/**
 * Where the site's server asks who the visitor is: the user API's session route (decision 0011), at `SHADE_USER_URL`
 * when the deployment is split (decision 0006), else at `SHADE_API_URL`.
 */
export function userSessionUrl(env: { SHADE_API_URL: string, SHADE_USER_URL?: string }): string {
  return `${(env.SHADE_USER_URL || env.SHADE_API_URL).replace(/\/+$/, '')}/api/v1/user/auth/get-session`
}

/** Where the site's server asks who the visitor is: its environment's `SHADE_API_URL` and `SHADE_USER_URL`. */
export interface UserApi {
  SHADE_API_URL: string
  SHADE_USER_URL?: string
}

/** The visitor fields a deferred server island may read (editor plan rule 2: an allow-listed projection). */
export const VISITOR_FIELDS = ['name', 'email'] as const

/**
 * The user's projection for a server island: the allowed fields it reads (`fields`; `*` for all of
 * `VISITOR_FIELDS`), or null when nobody is signed in or the API can't say.
 */
export async function visitorProjection(api: UserApi, cookie: string, fields: readonly string[], fetcher: typeof fetch = fetch): Promise<Record<string, string> | null> {
  if (!cookie.includes('shade_user.')) return null
  try {
    const response = await fetcher(userSessionUrl(api), { headers: { cookie } })
    const session = response.ok ? await response.json() as { user?: Record<string, unknown> } | null : null
    const user = session?.user
    if (!user || typeof user !== 'object') return null
    const wanted = fields.includes('*') ? VISITOR_FIELDS : VISITOR_FIELDS.filter(field => fields.includes(field))
    return Object.fromEntries(wanted.flatMap(field => (typeof user[field] === 'string' ? [[field, user[field] as string]] : [])))
  } catch {
    // The API is away: render as signed out rather than not at all.
    return null
  }
}
