import type { AstroIntegration } from 'astro'
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * Content-Security-Policy for the built site (known issue 2.5). Caddy serves the pages as files, so the policy goes
 * into each page as a `<meta http-equiv>` tag, with the hashes of that page's own inline scripts: a script injected
 * into the page some other way (a field that slipped through as HTML) does not run. Framing is limited by Caddy's
 * X-Frame-Options (a meta policy cannot set frame-ancestors). The /preview page is server-rendered and keeps its
 * own header.
 */

export interface ContentSecurityOptions {
  /** Where the browser calls the CMS (forms, analytics, visitor accounts, shop): SHADE_VISITOR_URL or SHADE_API_URL. */
  visitorApiUrl: string
  /** Where the CMS serves media: images of live data blocks (decision 0014) come from there. */
  mediaBaseUrl?: string
}

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi

/** `'sha256-…'` sources for the page's inline scripts. JSON data (structured data for search engines) is not run. */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>()
  for (const [, attributes = '', body = ''] of html.matchAll(INLINE_SCRIPT)) {
    if (/type=["']?application\/(ld\+)?json/i.test(attributes)) continue
    hashes.add(`'sha256-${createHash('sha256').update(body).digest('base64')}'`)
  }
  return [...hashes]
}

/**
 * The policy for one page.
 * - Scripts: the site's own files and the page's inline scripts (by hash). `wasm-unsafe-eval` lets the Search
 *   block's Pagefind run its WebAssembly; it does not allow `eval`.
 * - Styles: inline too (the theme's variables, Pagefind's look). CSS cannot run code.
 * - Calls: the site and the CMS's visitor API. Images, fonts and everything else: the site only.
 */
export function sitePolicy(html: string, options: ContentSecurityOptions): string {
  const api = new URL(options.visitorApiUrl).origin
  const media = options.mediaBaseUrl ? [new URL(options.mediaBaseUrl).origin] : []
  const directives: [string, ...string[]][] = [
    ['default-src', '\'self\''],
    ['script-src', '\'self\'', '\'wasm-unsafe-eval\'', ...inlineScriptHashes(html)],
    ['style-src', '\'self\'', '\'unsafe-inline\''],
    ['img-src', '\'self\'', 'data:', ...media],
    ['font-src', '\'self\'', 'data:'],
    ['connect-src', '\'self\'', api],
    ['form-action', '\'self\'', api],
    ['base-uri', '\'self\''],
    ['object-src', '\'none\'']
  ]
  return directives.map(([name, ...sources]) => [name, ...new Set(sources)].join(' ')).join('; ')
}

/** Adds the policy to a page, first thing after `<meta charset>` (a policy only covers what comes after it). */
export function withContentSecurity(html: string, options: ContentSecurityOptions): string {
  if (/http-equiv=["']?content-security-policy/i.test(html)) return html
  const meta = `<meta http-equiv="content-security-policy" content="${sitePolicy(html, options)}">`
  const charset = /<meta\s+charset=[^>]*>/i.exec(html)
  if (charset) return html.slice(0, charset.index + charset[0].length) + meta + html.slice(charset.index + charset[0].length)
  return html.replace(/<head[^>]*>/i, head => head + meta)
}

/** Runs after the other build steps, so the hashes match the pages as they are served. List it last. */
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
