import { ShadeApiError } from '@shadestack/core/sdk'
import type { ContentPreview } from '@shadestack/core/schema'
import type { PublishedPage } from '@shadestack/render'
import { policyDirectives, policyText } from './policy.ts'
import type { SiteReads } from './pages.ts'

/*
 * A frontend's preview route (decision 0017): the website plugin's Preview links every frontend to
 * `<Preview address>/preview?token=…`, a signed token of ten minutes, and the admin may show it in a frame. The route
 * reads the draft with the token (SHADE checks it) and renders it like a page, with the contract SHADE's own Astro site
 * keeps: 400 without a token, the expiry message for a token SHADE refuses, never cached, indexed or sent on as a
 * referrer, and the site's Content-Security-Policy with only the admin allowed to frame it. The framework packages
 * build their route on these (`@shadestack/next`, `@shadestack/nuxt`, `@shadestack/sveltekit`).
 */

/** What the route answers for a link without a token, and for one SHADE refuses, as SHADE's own site does. */
export const PREVIEW_MESSAGES = {
  missing: 'Missing preview token',
  expired: 'This preview link has expired. Open the preview again from the editor.'
} as const

/** The draft, or the status and message to answer with. */
export type PreviewRead = { page: PublishedPage } | { status: 400 | 401 | 404, message: string }

/**
 * The draft for the route's `token` (as the framework gives the query value: anything but a non-empty string is no
 * token). 400 without one, never asking SHADE; 401 or 404, with the expiry message, when SHADE refuses the token or
 * the page is gone. Any other failure is thrown: SHADE being away is not an expired link.
 */
export async function readPreview(client: Pick<SiteReads, 'preview'>, token: unknown): Promise<PreviewRead> {
  if (typeof token !== 'string' || !token) return { status: 400, message: PREVIEW_MESSAGES.missing }
  try {
    return { page: await client.preview(token) }
  } catch (error) {
    if (error instanceof ShadeApiError && (error.status === 401 || error.status === 404)) return { status: error.status, message: PREVIEW_MESSAGES.expired }
    throw error
  }
}

/** What a core preview route reads (C14): the content, or the status and message to answer with. */
export type ContentPreviewRead = { preview: ContentPreview } | { status: 400 | 401 | 404, message: string }

/**
 * What a core preview link shows (C14), for a site's own preview route: an entry's draft or a version set (a release), in the
 * published shapes (`client.contentPreview(token)`). The same contract as `readPreview`: 400 without a token, never asking
 * SHADE; 401 or 404, with the expiry message, for a link SHADE refuses (expired, revoked, its maker may no longer read
 * it) or whose content is gone. Any other failure is thrown. Answer with `previewHeaders()`: the token is in the
 * address, which must never be cached, indexed or sent on as a referrer.
 */
export async function readContentPreview(client: { contentPreview: (token: string) => Promise<ContentPreview> }, token: unknown): Promise<ContentPreviewRead> {
  if (typeof token !== 'string' || !token) return { status: 400, message: PREVIEW_MESSAGES.missing }
  try {
    return { preview: await client.contentPreview(token) }
  } catch (error) {
    if (error instanceof ShadeApiError && (error.status === 401 || error.status === 404)) return { status: error.status, message: PREVIEW_MESSAGES.expired }
    throw error
  }
}

/**
 * The preview's headers besides its policy, on the page and on any data the framework fetches for it: never cached
 * or indexed, and its address (with the token) never sent on as a referrer.
 */
export function previewHeaders(): Record<string, string> {
  return { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' }
}

/** The environment the preview's policy reads, as the site's own middleware does. */
export interface PreviewEnv {
  SHADE_API_URL?: string | undefined
  SHADE_ACCOUNT_URL?: string | undefined
  SHADE_MEDIA_BASE_URL?: string | undefined
}

/**
 * The preview's Content-Security-Policy: the site's policy (`policyDirectives`) with the page's own scripts and
 * styles as the framework marks them (`scripts`, `styles`: its nonce, or hashes of what it wrote), and
 * `frame-ancestors` so only the admin (`SHADE_API_URL`'s origin) may show it in a frame. The account API is
 * `SHADE_ACCOUNT_URL`, else `SHADE_API_URL`; media `SHADE_MEDIA_BASE_URL`, else `<SHADE_API_URL>/uploads`. Throws without
 * `SHADE_API_URL`.
 */
export function previewPolicyFromEnv(env: PreviewEnv, sources: { scripts: readonly string[], styles: readonly string[] }): string {
  const apiUrl = env.SHADE_API_URL
  if (!apiUrl) throw new Error('Set SHADE_API_URL: the preview\'s policy lets only the admin frame it')
  const directives = policyDirectives({ accountApiUrl: env.SHADE_ACCOUNT_URL || apiUrl, mediaBaseUrl: env.SHADE_MEDIA_BASE_URL || `${apiUrl}/uploads`, ...sources })
  return policyText([...directives, ['frame-ancestors', '\'self\'', new URL(apiUrl).origin]])
}

/** Whether a request's path is the preview route (`/preview`, or `/preview/`), under the site's base path. */
export function isPreviewPath(pathname: string, base = ''): boolean {
  return pathname.replace(/\/+$/, '') === `${base.replace(/\/+$/, '')}/preview`
}
