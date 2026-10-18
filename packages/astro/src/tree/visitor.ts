import { visitorSessionUrl } from '../blocks/visitor'

/** Where the site's server asks who the visitor is: its environment's `SHADE_API_URL` and `SHADE_VISITOR_URL`. */
export interface VisitorApi {
  SHADE_API_URL: string
  SHADE_VISITOR_URL?: string
}

/** The visitor fields a deferred server island may read (editor plan rule 2: an allow-listed projection). */
export const VISITOR_FIELDS = ['name', 'email'] as const

/**
 * The signed-in visitor's projection for a server island: the allowed fields it reads (`fields`; `*` for all of
 * `VISITOR_FIELDS`), or null when nobody is signed in or the API can't say.
 */
export async function visitorProjection(api: VisitorApi, cookie: string, fields: readonly string[], fetcher: typeof fetch = fetch): Promise<Record<string, string> | null> {
  if (!cookie.includes('shade_visitor.')) return null
  try {
    const response = await fetcher(visitorSessionUrl(api), { headers: { cookie } })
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
