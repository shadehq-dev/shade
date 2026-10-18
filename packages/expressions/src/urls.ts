import type { Expression } from './ast'

/*
 * URLs pass a scheme allow-list (editor plan rule 3): no `javascript:`, `data:` or `vbscript:`, and no tricks that
 * browsers undo (a tab or newline inside the scheme, a backslash read as a slash). One set of rules, in three places:
 * - `@shadecms/tree` checks URLs written in a tree when it is saved (it re-exports these);
 * - `knownUrlProblem` checks, when a tree is saved, the texts an expression gives that are known then (a literal, a
 *   ternary's literal branches, a `??` fallback, a literal start such as `'javascript:' + x`);
 * - the runtime's `url` (runtime.ts) checks what an expression gives when it runs, on the server and in compiled
 *   client island code (`compileTemplate` wraps URL attributes in it), so state set from `event.value` or an entry's
 *   text can't become a script link either.
 */

/** Schemes a link may use (`href`): the web, email and phone. */
export const LINK_SCHEMES = ['http', 'https', 'mailto', 'tel'] as const
/** Schemes a quotation's source may use (`cite`): the web. It is never fetched, only shown. */
export const WEB_SCHEMES = ['http', 'https'] as const
/**
 * Schemes media may use (`src` of audio, video, source and track, a video's `poster`): https only, besides addresses
 * on the site. The browser fetches them with the page, so plain http would be mixed content.
 */
export const MEDIA_SCHEMES = ['https'] as const
/** No scheme at all: only an address on the site (an image's `src`, besides a media library image). */
export const SITE_ONLY = [] as const

/** Schemes no allow-list may hold: they run script, hold a document or read local files. */
export const NEVER_SCHEMES: ReadonlySet<string> = new Set(['javascript', 'vbscript', 'data', 'file', 'blob', 'filesystem', 'about'])

/** The longest URL accepted. */
export const MAX_URL = 2000

/** A scheme as an allow-list names it: `https`, `mailto`. */
export const SCHEME_NAME = /^[a-z][a-z0-9+.-]{0,31}$/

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

const schemeProblem = (scheme: string, schemes: readonly string[]) =>
  schemes.includes(scheme) && !NEVER_SCHEMES.has(scheme) ? null : `URLs with ${scheme}: are not allowed here (allowed: ${schemes.length ? schemes.map(s => `${s}:`).join(', ') : 'only addresses on the site'})`

/**
 * Why `url` may not be used with these schemes, or null when it may. Relative URLs (`/about`, `#top`, `?page=2`,
 * `./x`, `../x`) are always allowed: they stay on the site. Anything else needs a scheme from the list, and `http(s)`
 * an authority (`https://host`). With no schemes (`SITE_ONLY`), only relative URLs are. `javascript:`, `data:` and
 * the other `NEVER_SCHEMES` are refused even when a list names them.
 */
export function urlProblem(url: string, schemes: readonly string[]): string | null {
  if (url.length === 0) return 'A URL cannot be empty'
  if (url.length > MAX_URL) return `A URL may be at most ${MAX_URL} characters`
  if (hasUnsafeCharacter(url)) return 'A URL cannot contain spaces, control characters or backslashes'
  if (RELATIVE.test(url)) return null
  if (schemes.length === 0) return 'Only an address on the site is allowed here, starting with /'
  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase()
  if (!scheme) return 'A URL must start with a scheme (such as https://), /, #, ? or ./'
  const problem = schemeProblem(scheme, schemes)
  if (problem) return problem
  if ((scheme === 'http' || scheme === 'https') && !/^https?:\/\/[^/?#]/i.test(url)) return `A ${scheme} URL needs a host: ${scheme}://example.com`
  return null
}

/** `value` when it is a string that passes `urlProblem` for these schemes (surrounding spaces trimmed), else null. */
export function safeUrl(value: unknown, schemes: readonly string[] = LINK_SCHEMES): string | null {
  if (typeof value !== 'string') return null
  const url = value.trim()
  return urlProblem(url, schemes) === null ? url : null
}

/**
 * Why the start of a URL, known before the rest, already can't be used with these schemes, or null. A start that
 * names its scheme (`javascript:`) or holds a character a URL can't have is refused; anything else depends on the rest.
 */
export function urlStartProblem(start: string, schemes: readonly string[]): string | null {
  if (start.length > MAX_URL) return `A URL may be at most ${MAX_URL} characters`
  if (hasUnsafeCharacter(start)) return 'A URL cannot contain spaces, control characters or backslashes'
  if (RELATIVE.test(start)) return null
  const scheme = SCHEME.exec(start)?.[1]?.toLowerCase()
  if (!scheme) return null
  if (schemes.length === 0) return 'Only an address on the site is allowed here, starting with /'
  return schemeProblem(scheme, schemes)
}

/** A text an expression gives that is known when it is saved: all of it, or only its start. */
interface KnownText {
  text: string
  whole: boolean
  /** The part of the expression it comes from. */
  path: string
}

const MAX_KNOWN = 64
const join = (path: string, key: string) => path ? `${path}.${key}` : key

/** The texts `node` may give that are known without data: what flows straight to its result. */
function knownTexts(node: Expression, path: string): KnownText[] {
  switch (node.type) {
    case 'literal':
      return typeof node.value === 'string' ? [{ text: node.value, whole: true, path }] : []
    case 'conditional':
      return [...knownTexts(node.then, join(path, 'then')), ...knownTexts(node.else, join(path, 'else'))].slice(0, MAX_KNOWN)
    case 'binary': {
      if (node.operator === '??') return [...knownTexts(node.left, join(path, 'left')), ...knownTexts(node.right, join(path, 'right'))].slice(0, MAX_KNOWN)
      if (node.operator !== '+') return []
      const out: KnownText[] = []
      const rights = knownTexts(node.right, join(path, 'right'))
      for (const left of knownTexts(node.left, join(path, 'left'))) {
        // Whatever the right side gives, the left side's text starts the result.
        out.push({ text: left.text, whole: false, path: left.path })
        if (left.whole) for (const right of rights) out.push({ text: left.text + right.text, whole: right.whole, path })
        if (out.length >= MAX_KNOWN) break
      }
      return out.slice(0, MAX_KNOWN)
    }
    default:
      return []
  }
}

/**
 * Why a text the expression gives, known when it is saved, can't be a URL with these schemes, or null: a literal
 * `'javascript:alert(1)'`, a ternary's or a fallback's literal branch, or a literal start (`'javascript:' + x`). With
 * the part it comes from (`at`, a path inside the expression). What depends on data is checked when the expression
 * runs (the runtime's `url`).
 */
export function knownUrlProblem(expression: Expression, schemes: readonly string[]): { message: string, at: string } | null {
  for (const known of knownTexts(expression, '')) {
    const problem = known.whole ? urlProblem(known.text, schemes) : urlStartProblem(known.text, schemes)
    if (problem) return { message: problem, at: known.path }
  }
  return null
}
