import type { AstroIntegration } from 'astro'
import { renderServerIslandRuntime } from 'astro/runtime/server/render/server-islands.js'
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * Content-Security-Policy for the built site (known issue 2.5). Caddy serves the pages as files, so the policy goes
 * into each page as a `<meta http-equiv>` tag, with the hashes of the inline scripts and styles the page itself wrote,
 * never of what its content holds: a script or style that slipped into the body as HTML (a field rendered as markup by
 * a bug) does not apply. What is hashed:
 * - the `<head>`'s inline scripts and `<style>` blocks: the layout writes the head (the theme, the site's styles, the
 *   colour mode script, plugins' heads, Astro's component styles), and no stored content goes there but escaped
 *   attributes and checked JSON-LD;
 * - in the body, only Astro's own server island scripts, each held to the exact shape Astro writes
 *   (`isServerIslandScript`);
 * - `style` attributes only as an image's focal point (`Image` in `@shadestack/astro/site`), by the hashes of their
 *   values with `'unsafe-hashes'`, only on a page that has some; the renderer and the embed sanitiser write none.
 * The scripts Astro bundles from components are written as files, never inline (`contentSecurity` sets that up), so
 * `'self'` covers them. A frontend's own inline script or style goes in the head, or in a file.
 * Framing is limited by Caddy's X-Frame-Options (a meta policy cannot set frame-ancestors). The /preview page is
 * server-rendered: the site's middleware gives it the same policy as a header (`previewPolicy`), with only the admin
 * allowed to frame it.
 */

export interface ContentSecurityOptions {
  /** Where the browser calls SHADE (forms, analytics, user accounts, shop): SHADE_USER_URL or SHADE_API_URL. */
  userApiUrl: string
  /** Where SHADE serves media: images of live data blocks (decision 0017) come from there. */
  mediaBaseUrl?: string
}

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi
const INLINE_STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi

/** A hash source for text in the page, with its line breaks as the browser reads them (`\r\n` and `\r` as `\n`). */
const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text.replace(/\r\n?/g, '\n')).digest('base64')}'`

const ENTITIES: Record<string, string> = { quot: '"', apos: '\'', amp: '&', lt: '<', gt: '>', nbsp: String.fromCodePoint(0xa0) }

/** An attribute's value as the browser reads it: character references decoded (an unknown name is left as written). */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (reference, name: string) => {
    if (!name.startsWith('#')) return ENTITIES[name] ?? reference
    const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : String.fromCodePoint(0xfffd)
  })
}

/** What the page's `<head>` holds (empty without one): only the layout writes there. */
const headOf = (html: string) => /<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/i.exec(html)?.[1] ?? ''

/** Astro's server island replacer, as it writes it once before a page's first deferred island. */
const SERVER_ISLAND_REPLACER = /^<script>([\s\S]+)<\/script>$/.exec(renderServerIslandRuntime())?.[1]
if (!SERVER_ISLAND_REPLACER) throw new Error('Astro writes its server island runtime differently: update content-security.ts')

/**
 * A pattern for the script Astro writes per deferred server island, from its template: `<S>` a JSON string (Astro's
 * `stringifyForScript`, so no `<`), `<H>` a JSON object of strings (the adapter's headers), `<U>` the island's address
 * on this site and `<I>` its id. Anything else in the script makes it no island's.
 */
function islandShape(template: string): RegExp {
  const string = String.raw`"(?:[^"\\<\n]|\\[^\n])*"`
  const parts: Record<string, string> = {
    '<S>': string,
    '<H>': String.raw`\{(?:${string}:${string}(?:,${string}:${string})*)?\}`,
    '<U>': String.raw`"(?:/[\w.~%-]+)*/_server-islands/[\w-]+/?(?:\?[\w.~%=&+-]*)?"`,
    '<I>': '"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"'
  }
  const pattern = template.split(/(<[SHUI]>)/).map(part => parts[part] ?? part.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('')
  return new RegExp(`^${pattern}$`)
}

/** The scripts Astro writes per island (astro/dist/runtime/server/render/server-islands.js): GET, or POST for long props. */
const SERVER_ISLAND_SCRIPTS = [
  islandShape(`const headers = new Headers(<H>);
let response = await fetch(<U>, { headers }).catch(() => {});replaceServerIsland(<I>, response);`),
  islandShape(`let data = {
\tencryptedComponentExport: <S>,
\tencryptedProps: <S>,
\tencryptedSlots: <S>,
};
const headers = new Headers({ 'Content-Type': 'application/json', ...<H> });
let response = await fetch(<U>, {
\tmethod: 'POST',
\tbody: JSON.stringify(data),
\theaders,
}).catch(() => {});replaceServerIsland(<I>, response);`)
]

/** Whether an inline script's text is one Astro writes for a deferred server island, exactly. */
const isServerIslandScript = (text: string) => text === SERVER_ISLAND_REPLACER || SERVER_ISLAND_SCRIPTS.some(shape => shape.test(text))

/**
 * `'sha256-…'` sources for the inline scripts the page wrote: those in its `<head>`, and Astro's server island scripts
 * anywhere. JSON data (structured data for search engines, islands' data) is not run.
 */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>()
  for (const [, attributes = '', body = ''] of headOf(html).matchAll(INLINE_SCRIPT)) {
    if (/type=["']?application\/(ld\+)?json/i.test(attributes)) continue
    hashes.add(sha256(body))
  }
  for (const [, , body = ''] of html.matchAll(INLINE_SCRIPT)) {
    if (isServerIslandScript(body.replace(/\r\n?/g, '\n'))) hashes.add(sha256(body))
  }
  return [...hashes]
}

/** `'sha256-…'` sources for the `<head>`'s `<style>` blocks: the theme's variables and web fonts, the site's styles. */
export function inlineStyleHashes(html: string): string[] {
  return [...new Set([...headOf(html).matchAll(INLINE_STYLE)].map(([, body = '']) => sha256(body)))]
}

/** What holds no attributes: comments, and the text of scripts, styles and the other elements the browser reads as text. */
const NOT_TAGS = /<!--[\s\S]*?-->|(<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)\b(?:"[^"]*"|'[^']*'|[^'">])*>)[\s\S]*?<\/\2\s*>/gi
/** A start tag with its attributes (group 1); a quoted value may hold `>`. */
const START_TAG = /<[a-z][^\s/>]*((?:"[^"]*"|'[^']*'|[^'">])*)>/gi
/** One attribute: its name, and its value in double quotes, single quotes or none. */
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
/** The one `style` attribute the page writes itself: an image's focal point (`Image` in `@shadestack/astro/site`). */
const FOCAL_POINT = /^object-position: -?\d{1,4}% -?\d{1,4}%$/

/**
 * `'sha256-…'` sources for the page's `style` attributes that are an image's focal point (`FOCAL_POINT`): each the
 * hash of the value as the browser reads it (in either quotes or none, character references decoded), which is what
 * it checks against `'unsafe-hashes'`. Only a tag's first `style` counts, as in the browser; comments and the text of
 * scripts and styles hold no attributes.
 */
export function styleAttributeHashes(html: string): string[] {
  const hashes = new Set<string>()
  // Such an element's own start tag stays (a `<textarea style>` applies); its text goes.
  const tags = html.replace(NOT_TAGS, (_match, start?: string) => start ?? '')
  for (const [, attributes = ''] of tags.matchAll(START_TAG)) {
    for (const [, name = '', double, single, bare] of attributes.matchAll(ATTRIBUTE)) {
      if (name.toLowerCase() !== 'style') continue
      const value = decodeEntities(double ?? single ?? bare ?? '')
      if (FOCAL_POINT.test(value)) hashes.add(sha256(value))
      break
    }
  }
  return [...hashes]
}

/*
 * Plugins' outside hosts, as in shade/kernel/content-sources.ts. Copied, not imported: this file is loaded with
 * the Astro config, and importing the shade package there breaks the build's later hooks. The test checks that both
 * accept the same hosts.
 */
const SOURCE_KINDS = ['img', 'media', 'frame', 'connect', 'script', 'style', 'font'] as const
export const CONTENT_SOURCE = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/
type ContentSources = Partial<Record<(typeof SOURCE_KINDS)[number], string[]>>

/** Only the known kinds, and only valid hosts (at most 20 per kind). */
function validSources(value: unknown): ContentSources {
  const sources: ContentSources = {}
  if (!value || typeof value !== 'object') return sources
  for (const kind of SOURCE_KINDS) {
    const list = (value as Record<string, unknown>)[kind]
    if (!Array.isArray(list)) continue
    const valid = list.filter((source): source is string => typeof source === 'string' && source.length <= 200 && CONTENT_SOURCE.test(source)).slice(0, 20)
    if (valid.length) sources[kind] = valid
  }
  return sources
}

/** The directives extended with the hosts; a directive left to `default-src` is added as `'self'` plus them. */
function withSources(directives: [string, ...string[]][], sources: ContentSources): [string, ...string[]][] {
  const out = directives.map(([name, ...values]): [string, ...string[]] => [name, ...values, ...(sources[name.replace(/-src$/, '') as keyof ContentSources] ?? [])])
  for (const kind of SOURCE_KINDS) {
    if (sources[kind]?.length && !directives.some(([name]) => name === `${kind}-src`)) out.push([`${kind}-src`, '\'self\'', ...sources[kind]])
  }
  return out
}

/**
 * The outside hosts the page's switched-on plugins need (`<meta name="shade-content-sources">`, written by the
 * layout). Read only from the page's `<head>`, so content in the body can never widen the policy, and checked again.
 */
export function pageContentSources(html: string): ContentSources {
  const content = /<meta\s+name=["']?shade-content-sources["']?\s+content="([^"]*)"/i.exec(headOf(html))?.[1]
  if (!content) return {}
  try {
    return validSources(JSON.parse(decodeEntities(content)))
  } catch {
    return {}
  }
}

/**
 * The policy for one page.
 * - Scripts: the site's own files and the inline scripts the page wrote (by hash: `inlineScriptHashes`).
 *   `wasm-unsafe-eval` lets the Search block's Pagefind run its WebAssembly; it does not allow `eval`.
 * - Styles: the site's own files, the head's `<style>` blocks and, with `'unsafe-hashes'` only on a page that has
 *   some, its images' focal points (each by hash): CSS put in some other way doesn't apply.
 * - Calls: the site and SHADE's user API. Images, fonts and everything else: the site only.
 * - Plus the outside hosts of switched-on plugins (`pageContentSources`): an embedded map's frame, say.
 */
export function sitePolicy(html: string, options: ContentSecurityOptions): string {
  const attributes = styleAttributeHashes(html)
  const api = new URL(options.userApiUrl).origin
  const media = options.mediaBaseUrl ? [new URL(options.mediaBaseUrl).origin] : []
  const directives: [string, ...string[]][] = [
    ['default-src', '\'self\''],
    ['script-src', '\'self\'', '\'wasm-unsafe-eval\'', ...inlineScriptHashes(html)],
    ['style-src', '\'self\'', ...inlineStyleHashes(html), ...(attributes.length ? ['\'unsafe-hashes\'', ...attributes] : [])],
    ['img-src', '\'self\'', 'data:', ...media],
    // Web fonts: copied into the site by the build; the preview loads them from SHADE's media.
    ['font-src', '\'self\'', 'data:', ...media],
    ['connect-src', '\'self\'', api],
    ['form-action', '\'self\'', api],
    ['base-uri', '\'self\''],
    ['object-src', '\'none\'']
  ]
  return withSources(directives, pageContentSources(html)).map(([name, ...sources]) => [name, ...new Set(sources)].join(' ')).join('; ')
}

/**
 * The policy of the server-rendered /preview page, sent as a header: the site's policy for its HTML, plus
 * `frame-ancestors` so only the admin's visual editor may show it in a frame. Its styles are hashed too, with no
 * `'unsafe-inline'`: on the editor's canvas `connectCanvas` (`@shadestack/client/canvas`) writes what the editor
 * changes (the unsaved styles, its outlines) into constructed style sheets, which `style-src` doesn't restrict.
 */
export function previewPolicy(html: string, options: ContentSecurityOptions & { adminOrigin: string }): string {
  return `${sitePolicy(html, options)}; frame-ancestors 'self' ${new URL(options.adminOrigin).origin}`
}

/** Adds the policy to a page, first thing after `<meta charset>` (a policy only covers what comes after it). */
export function withContentSecurity(html: string, options: ContentSecurityOptions): string {
  if (/http-equiv=["']?content-security-policy/i.test(html)) return html
  const meta = `<meta http-equiv="content-security-policy" content="${sitePolicy(html, options)}">`
  const charset = /<meta\s+charset=[^>]*>/i.exec(html)
  if (charset) return html.slice(0, charset.index + charset[0].length) + meta + html.slice(charset.index + charset[0].length)
  return html.replace(/<head[^>]*>/i, head => head + meta)
}

/**
 * Whether Vite may write an asset into the page instead of a file: never a script, so the scripts Astro bundles from
 * components are files the policy's `'self'` covers, and no inline script in the body is one the page wrote. Anything
 * else as Vite decides (undefined).
 */
export const inlineAsset = (file: string): false | undefined => (/\.[cm]?js$/.test(file) ? false : undefined)

/** Runs after the other build steps, so the hashes match the pages as they are served. List it last (only the static host's files come after). */
export function contentSecurity(options: ContentSecurityOptions): AstroIntegration {
  return {
    name: 'shade-content-security',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({ vite: { build: { assetsInlineLimit: inlineAsset } } })
      },
      'astro:build:done': async ({ dir, logger }) => {
        const outDir = fileURLToPath(dir)
        const pages = (await readdir(outDir, { recursive: true })).filter(file => file.endsWith('.html'))
        for (const page of pages) {
          const path = join(outDir, page)
          await writeFile(path, withContentSecurity(await readFile(path, 'utf8'), options))
        }
        logger.info(`[csp] added a Content-Security-Policy to ${pages.length} pages`)
      }
    }
  }
}
