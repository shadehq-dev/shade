import { createHash } from 'node:crypto'

/*
 * Content-Security-Policy for the admin screens (known issue 2.5). The admin is a single-page app: its scripts are
 * files under /_nuxt plus three inline scripts Nuxt writes into the page (the import map, the color-mode script and
 * the runtime config). Those are allowed by hash, computed from the page as it is sent, so no inline script that
 * Nuxt did not write can run. The API's own answers get a policy that loads nothing (app.ts).
 */

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi

/** `'sha256-…'` sources for the page's inline scripts. JSON data blocks are not run, so they need no hash. */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>()
  for (const [, attributes = '', body = ''] of html.matchAll(INLINE_SCRIPT)) {
    if (/type=["']?application\/json/i.test(attributes)) continue
    hashes.add(`'sha256-${createHash('sha256').update(body).digest('base64')}'`)
  }
  return [...hashes]
}

export interface AdminPolicyOptions {
  /** The page as it is sent. */
  html: string
  /** Where stored media are served from (`storageBaseUrl`): the media library shows them. */
  mediaBaseUrl: string
  /** The site (SITE_URL), whose /preview the page editor frames. */
  siteOrigin: string
}

/**
 * The policy for an admin page.
 * - Scripts: same origin and the page's own inline scripts (by hash).
 * - Styles: same origin and inline. Nuxt UI writes its theme colors into a `<style>` at runtime; CSS cannot run
 *   code, so allowing inline styles is the usual trade-off.
 * - Frames: the site's preview. `https:` too, because the preview link uses the Site URL setting, which an admin
 *   can change without restarting the CMS.
 * - Nothing may frame the admin, forms only post here, and `<base>` and plugins (`<object>`) are off.
 */
export function adminPolicy(options: AdminPolicyOptions): string {
  const media = new URL(options.mediaBaseUrl, 'http://localhost').origin
  const directives: [string, ...string[]][] = [
    ['default-src', '\'self\''],
    ['script-src', '\'self\'', ...inlineScriptHashes(options.html)],
    ['style-src', '\'self\'', '\'unsafe-inline\''],
    ['img-src', '\'self\'', 'data:', 'blob:', media],
    ['media-src', '\'self\'', 'blob:', media],
    ['font-src', '\'self\'', 'data:'],
    ['connect-src', '\'self\''],
    ['frame-src', '\'self\'', options.siteOrigin, 'https:'],
    ['frame-ancestors', '\'none\''],
    ['form-action', '\'self\''],
    ['base-uri', '\'self\''],
    ['object-src', '\'none\'']
  ]
  return directives.map(([name, ...sources]) => [name, ...new Set(sources)].join(' ')).join('; ')
}
