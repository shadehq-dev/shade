/*
 * The first-party cookies a withdrawn category declared (decision 0018 point 6), expired when the visitor takes their
 * consent back. Free of the DOM: the runtime gives `document.cookie` and the page's host name.
 */

/** A cookie a category declares, as the banner's data carries it. */
export interface DeclaredCookie {
  name: string
  firstParty: boolean
}

/** The names in a `document.cookie` string. */
const cookieNames = (cookies: string) => cookies.split(';').map(pair => pair.split('=')[0]!.trim()).filter(Boolean)

/**
 * The cookies of the page to expire for `declared`: first-party ones only (an outside host's cookies are not the site's
 * to touch), by exact name, or every cookie starting with the part before a trailing `*`.
 */
export function cookiesToExpire(declared: readonly DeclaredCookie[], documentCookie: string): string[] {
  const present = cookieNames(documentCookie)
  const out = new Set<string>()
  for (const cookie of declared) {
    if (!cookie.firstParty) continue
    if (cookie.name.endsWith('*')) {
      const prefix = cookie.name.slice(0, -1)
      for (const name of present) if (name.startsWith(prefix)) out.add(name)
    } else if (present.includes(cookie.name)) {
      out.add(cookie.name)
    }
  }
  return [...out].sort()
}

/**
 * The `document.cookie` assignments that expire `name` wherever the site may have set it: on the path `/` for the host
 * alone and for each of its parent domains (`shop.example.org`, `example.org`), since a cookie is only removed with the
 * domain it was set with. Never for a bare top-level name.
 */
export function expiringAssignments(name: string, hostname: string): string[] {
  const parts = hostname.split('.')
  const domains = parts.length > 1 ? parts.slice(0, -1).map((_, index) => parts.slice(index).join('.')) : []
  return [`${name}=; Max-Age=0; path=/`, ...domains.map(domain => `${name}=; Max-Age=0; path=/; domain=${domain}`)]
}
