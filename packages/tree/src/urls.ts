/*
 * URLs in the tree pass a scheme allow-list (editor plan rule 3): no `javascript:`, `data:` or `vbscript:`, and no
 * tricks that browsers undo (a tab or newline inside the scheme, a backslash read as a slash). `validateTree` checks
 * literals when a tree is saved; the renderers (B4) check what a binding gives with the same `safeUrl` when the page is
 * rendered, since a bound URL is only known then.
 */

/** Schemes a link may use (`href`): the web, email and phone. */
export const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'] as const
/** Schemes media and quotations may use (`src`, `poster`, `cite`): the web only. */
export const WEB_SCHEMES = ['http', 'https'] as const

/** The longest URL accepted. */
export const MAX_URL = 2000

/** Relative forms accepted without a scheme: a path from the root (not `//`, which leaves the site), a fragment, a query, `./`, `../`. */
const RELATIVE = /^(\/(?![/\\])|#|\?|\.\.?\/)/
const SCHEME = /^([a-z][a-z0-9+.-]*):/i
/** Whitespace, control characters (C0, DEL, C1) and backslashes: browsers drop or reinterpret them. */
function hasUnsafeCharacter(url: string): boolean {
  for (const character of url) {
    const code = character.codePointAt(0)!
    if (code <= 0x20 || (code >= 0x7F && code <= 0x9F) || character === '\\' || /\s/.test(character)) return true
  }
  return false
}

/**
 * Why `url` may not be used with these schemes, or null when it may. Relative URLs (`/about`, `#top`, `?page=2`,
 * `./x`, `../x`) are always allowed; anything else needs a scheme from the list, and `http(s)` an authority
 * (`https://host`).
 */
export function urlProblem(url: string, schemes: readonly string[]): string | null {
  if (url.length === 0) return 'A URL cannot be empty'
  if (url.length > MAX_URL) return `A URL may be at most ${MAX_URL} characters`
  if (hasUnsafeCharacter(url)) return 'A URL cannot contain spaces, control characters or backslashes'
  if (RELATIVE.test(url)) return null
  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase()
  if (!scheme) return 'A URL must start with a scheme (such as https://), /, #, ? or ./'
  if (!schemes.includes(scheme)) return `URLs with ${scheme}: are not allowed here (allowed: ${schemes.map(s => `${s}:`).join(', ')})`
  if ((scheme === 'http' || scheme === 'https') && !/^https?:\/\/[^/?#]/i.test(url)) return `A ${scheme} URL needs a host: ${scheme}://example.com`
  return null
}

/** `value` when it is a string that passes `urlProblem` for these schemes (surrounding spaces trimmed), else null. */
export function safeUrl(value: unknown, schemes: readonly string[] = LINK_SCHEMES): string | null {
  if (typeof value !== 'string') return null
  const url = value.trim()
  return urlProblem(url, schemes) === null ? url : null
}
