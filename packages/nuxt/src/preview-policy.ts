import { scriptHashes, styleHashes } from '@shadestack/client/content-security'
import { previewHeaders, previewPolicyFromEnv } from '@shadestack/client/preview'

/*
 * The preview page's headers in Nuxt (decision 0017), for the module's server plugin (`runtime/server/preview-policy.ts`):
 * on the server only (the hashes are Node's), so apart from the package's main entry, which pages import.
 */

/** The parts of the page Nuxt's renderer hands its `render:html` hook (each a list of markup). */
export interface PreviewHtml {
  /** What the app's head and Nuxt wrote in `<head>`: its own. */
  head: readonly string[]
  /** The app's rendered body: the draft's content, never hashed. */
  body: readonly string[]
  /** What Nuxt writes before `</body>` (the payload and the app's config): its own. */
  bodyAppend: readonly string[]
}

/**
 * The preview page's headers: never cached, indexed or sent on as a referrer, and, outside development (whose own
 * scripts the policy would block), the site's Content-Security-Policy with only the admin allowed to frame it. Only
 * what Nuxt and the app's head wrote counts as the page's own (`head`, `bodyAppend`), by hash: a script or style in
 * the rendered body never applies.
 */
export function previewPageHeaders(html: PreviewHtml, env: Record<string, string | undefined>, dev: boolean): Record<string, string> {
  if (dev) return previewHeaders()
  const own = [...html.head, ...html.bodyAppend].join('')
  return { ...previewHeaders(), 'content-security-policy': previewPolicyFromEnv(env, { scripts: scriptHashes(own), styles: styleHashes(own) }) }
}
