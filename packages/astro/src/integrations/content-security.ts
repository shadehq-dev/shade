import type { AstroIntegration } from 'astro'
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * Content-Security-Policy for the built site (known issue 2.5). Caddy serves the pages as files, so the policy goes
 * into each page as a `<meta http-equiv>` tag, with the hashes of that page's own inline scripts and `<style>` blocks:
 * a script or style injected into the page some other way (a field that slipped through as HTML) does not apply. The
 * pages write no `style` attributes (the renderer and the embed sanitiser never do), which hashes cannot allow.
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

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

/** `'sha256-…'` sources for the page's inline scripts. JSON data (structured data for search engines) is not run. */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>()
  for (const [, attributes = '', body = ''] of html.matchAll(INLINE_SCRIPT)) {
    if (/type=["']?application\/(ld\+)?json/i.test(attributes)) continue
    hashes.add(sha256(body))
  }
  return [...hashes]
}

/** `'sha256-…'` sources for the page's `<style>` blocks: the theme's variables and web fonts, the site's styles. */
export function inlineStyleHashes(html: string): string[] {
  return [...new Set([...html.matchAll(INLINE_STYLE)].map(([, body = '']) => sha256(body)))]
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

const ENTITIES: Record<string, string> = { '&quot;': '"', '&#34;': '"', '&#39;': '\'', '&amp;': '&', '&lt;': '<', '&gt;': '>' }

/**
 * The outside hosts the page's switched-on plugins need (`<meta name="shade-content-sources">`, written by the
 * layout). Read only from the page's `<head>`, so content in the body can never widen the policy, and checked again.
 */
export function pageContentSources(html: string): ContentSources {
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? ''
  const content = /<meta\s+name=["']?shade-content-sources["']?\s+content="([^"]*)"/i.exec(head)?.[1]
  if (!content) return {}
  try {
    return validSources(JSON.parse(content.replace(/&(quot|#34|#39|amp|lt|gt);/g, entity => ENTITIES[entity] ?? entity)))
  } catch {
    return {}
  }
}

/**
 * The policy for one page.
 * - Scripts: the site's own files and the page's inline scripts (by hash). `wasm-unsafe-eval` lets the Search
 *   block's Pagefind run its WebAssembly; it does not allow `eval`.
 * - Styles: the site's own files and the page's `<style>` blocks (by hash, `styles`): CSS put in some other way
 *   doesn't apply.
 * - Calls: the site and SHADE's user API. Images, fonts and everything else: the site only.
 * - Plus the outside hosts of switched-on plugins (`pageContentSources`): an embedded map's frame, say.
 */
export function sitePolicy(html: string, options: ContentSecurityOptions, styles: string[] = inlineStyleHashes(html)): string {
  const api = new URL(options.userApiUrl).origin
  const media = options.mediaBaseUrl ? [new URL(options.mediaBaseUrl).origin] : []
  const directives: [string, ...string[]][] = [
    ['default-src', '\'self\''],
    ['script-src', '\'self\'', '\'wasm-unsafe-eval\'', ...inlineScriptHashes(html)],
    ['style-src', '\'self\'', ...styles],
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
 * `frame-ancestors` so only the admin's visual editor may show it in a frame. Its styles stay `'unsafe-inline'`: on
 * the editor's canvas `connectCanvas` writes styles as the editor changes them (the unsaved styles, its outlines),
 * which no hash can name ahead.
 */
export function previewPolicy(html: string, options: ContentSecurityOptions & { adminOrigin: string }): string {
  return `${sitePolicy(html, options, ['\'unsafe-inline\''])}; frame-ancestors 'self' ${new URL(options.adminOrigin).origin}`
}

/** Adds the policy to a page, first thing after `<meta charset>` (a policy only covers what comes after it). */
export function withContentSecurity(html: string, options: ContentSecurityOptions): string {
  if (/http-equiv=["']?content-security-policy/i.test(html)) return html
  const meta = `<meta http-equiv="content-security-policy" content="${sitePolicy(html, options)}">`
  const charset = /<meta\s+charset=[^>]*>/i.exec(html)
  if (charset) return html.slice(0, charset.index + charset[0].length) + meta + html.slice(charset.index + charset[0].length)
  return html.replace(/<head[^>]*>/i, head => head + meta)
}

/** Runs after the other build steps, so the hashes match the pages as they are served. List it last (only the static host's files come after). */
export function contentSecurity(options: ContentSecurityOptions): AstroIntegration {
  return {
    name: 'shade-content-security',
    hooks: {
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
