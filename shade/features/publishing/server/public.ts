import type { PreviewLink, PublicMedia, PublicPage, PublicPageSummary, PublicSiteData } from '../shared/public'
import type { ServiceContext } from '../../../platform/context'

/*
 * Read models for the public API. Callers are API tokens with the `read` scope, whose user needs
 * `pages.read`, `media.read` and `theme.read`. Never expose drafts here, except via a
 * valid signed preview token.
 */

/**
 * Settings, theme and the published layout (navigation, footer).
 * - Settings without `deployWebhookUrl`/`defaultSeo` (`PublicSettings`), theme (`getTheme`),
 *   published navigation and footer (`getPublishedLayout`).
 * - `links`: resolve every page `LinkValue` in navigation/footer to its path (`/` for slug `""`,
 *   `/<slug>` otherwise). Links to unpublished pages are omitted (the site then hides that link).
 */
export async function getPublicSite(_ctx: ServiceContext): Promise<PublicSiteData> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/** Published pages as summaries (from `listPublishedSlugs` + titles/SEO noindex). */
export async function listPublicPages(_ctx: ServiceContext): Promise<PublicPageSummary[]> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/**
 * A published page, fully resolved for rendering.
 * - `getPublishedPage(slug)` (NOT_FOUND when missing/unpublished).
 * - Build `PublicSeo`: title = settings title template with `seo.title ?? page.title`; description =
 *   `seo.description ?? settings.defaultSeo.description`; image = `seo.image ?? settings.defaultSeo.image`;
 *   canonical = `seo.canonical ?? siteUrl + path`.
 * - `media`: every media id found in content + SEO (`findMediaReferences`), as `PublicMedia`.
 * - `links`: every page id referenced by a LinkValue in content → path; unpublished targets omitted.
 * Shared with `getPreviewPage` — factor the resolution into one private helper taking a content tree.
 */
export async function getPublicPage(_ctx: ServiceContext, _slug: string): Promise<PublicPage> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/** Media by ids (max 100; unknown ids omitted). Absolute URLs via `ctx.storage.url`. */
export async function getPublicMedia(_ctx: ServiceContext, _ids: string[]): Promise<PublicMedia[]> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/**
 * Draft rendering for the site's /preview route.
 * - `verifyPreviewToken(secret, token)`; `null` → UNAUTHORIZED "Preview link expired".
 * - Load the page and the version named in the token (NOT_FOUND if either is gone, or the version
 *   belongs to another page). Resolve it exactly like `getPublicPage`, but from that version's content,
 *   and force `seo.noindex = true`.
 * @param secret The app secret used to sign the token.
 */
export async function getPreviewPage(_ctx: ServiceContext, _token: string, _secret: string): Promise<PublicPage> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/**
 * Creates a preview link for the admin's "Preview" button.
 * - Permission: `pages.read`. NOT_FOUND for unknown page / version of another page.
 * - Version: `versionId` or the page's latest version (VALIDATION "Save a draft first" when none).
 * - `signPreviewToken(secret, { pageId, versionId })`; url = `${settings.siteUrl}/preview?token=…`.
 * - No audit entry (read-only).
 */
export async function createPreviewLink(
  _ctx: ServiceContext,
  _pageId: string,
  _versionId: string | undefined,
  _secret: string
): Promise<PreviewLink> {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}
