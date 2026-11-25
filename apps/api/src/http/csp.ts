import { createHash } from 'node:crypto'
import { withContentSources, type ContentSources } from '@shadestack/core/schema'

/*
 * Content-Security-Policy for the admin screens (known issue 2.5). The admin is a single-page app: its scripts are
 * files under /_nuxt plus three inline scripts Nuxt writes into the page (the import map, the color-mode script and
 * the runtime config). Those are allowed by hash, computed from the page as it is sent, so no inline script that
 * Nuxt did not write can run. The API's own answers get a policy that loads nothing (app.ts).
 */

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi

/**
 * `'sha256-…'` sources for the page's inline scripts, with their line breaks as the browser reads them (its parser turns
 * `\r\n` and `\r` into `\n` before it hashes). JSON data blocks are not run, so they need no hash.
 */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>()
  for (const [, attributes = '', body = ''] of html.matchAll(INLINE_SCRIPT)) {
    if (/type=["']?application\/(ld\+)?json/i.test(attributes)) continue
    hashes.add(`'sha256-${createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64')}'`)
  }
  return [...hashes]
}

export interface AdminPolicyOptions {
  /** The page as it is sent. */
  html: string
  /** Where stored media are served from (`storageBaseUrl`): the media library shows them. */
  mediaBaseUrl: string
  /**
   * The origins plugins' admin screens frame (`admin.frames`, decision 0013: the website plugin's Preview address, whose
   * /preview its editors frame); none without one.
   */
  frameOrigins: readonly string[]
  /** Outside hosts plugins' admin screens load from (`allowedSources.admin` in their manifests). */
  sources?: ContentSources
}

/**
 * The policy for an admin page.
 * - Scripts: same origin and the page's own inline scripts (by hash).
 * - Styles: same origin and inline. Nuxt UI writes its theme colors into a `<style>` at runtime; CSS cannot run
 *   code, so allowing inline styles is the usual trade-off.
 * - Frames: the origins plugins' screens frame (a setting such as the website plugin's Preview address, read per
 *   request, so a change needs no restart), and the hosts plugins declare. Never every `https:` page: the admin
 *   frames nothing else.
 * - Nothing may frame the admin, forms only post here, and `<base>` and plugins (`<object>`) are off.
 * - Plus the outside hosts the catalog's plugins declare for their admin screens.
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
    ['frame-src', '\'self\'', ...options.frameOrigins],
    ['frame-ancestors', '\'none\''],
    ['form-action', '\'self\''],
    ['base-uri', '\'self\''],
    ['object-src', '\'none\'']
  ]
  return withContentSources(directives, options.sources ?? {}).map(([name, ...sources]) => [name, ...new Set(sources)].join(' ')).join('; ')
}
