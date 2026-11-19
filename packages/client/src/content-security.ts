import { createHash } from 'node:crypto'

/*
 * The Content-Security-Policy SHADE gives a site's pages (decision 0017 point 6), the same for every framework: the
 * site's own files, SHADE's account API, its media, and the inline scripts and styles the page wrote itself, by hash or
 * by the framework's nonce, never `'unsafe-inline'`. What counts as the page's own is the framework's to say:
 * `@shadestack/astro` hashes the `<head>` and Astro's own server island scripts, the preview helpers of Next, Nuxt
 * and SvelteKit (`@shadestack/client/preview`) take the nonce or the parts of the page their framework writes.
 * Nothing here imports SHADE's other packages: Astro loads it with its config. On the server only (the hashes are
 * Node's); the policy itself (`policy.ts`) is plain.
 */

export { headOf, policyDirectives, policyText, type PolicyDirective, type PolicyOptions } from './policy.ts'

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gi
const INLINE_STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi

/** A hash source for text in the page, with its line breaks as the browser reads them (`\r\n` and `\r` as `\n`). */
export const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text.replace(/\r\n?/g, '\n')).digest('base64')}'`

/**
 * `'sha256-…'` sources for the inline scripts in `markup` (give only markup the page wrote itself, such as its
 * head): JSON data (structured data for search engines, islands' data) is not run, so not hashed.
 */
export function scriptHashes(markup: string): string[] {
  const hashes = new Set<string>()
  for (const [, attributes = '', body = ''] of markup.matchAll(INLINE_SCRIPT)) {
    if (/type=["']?application\/(ld\+)?json/i.test(attributes)) continue
    hashes.add(sha256(body))
  }
  return [...hashes]
}

/** `'sha256-…'` sources for the `<style>` blocks in `markup`: the theme's variables and web fonts, the site's styles. */
export function styleHashes(markup: string): string[] {
  return [...new Set([...markup.matchAll(INLINE_STYLE)].map(([, body = '']) => sha256(body)))]
}
