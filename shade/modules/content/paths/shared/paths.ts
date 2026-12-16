import * as z from 'zod'
import { Id, Slug, Timestamp } from '../../../../kernel/common.ts'

/** One published page in one of the site's visible languages (a page in three languages is three summaries). */
export const PublishedPageSummary = z.object({
  id: Id,
  /** Language code. */
  locale: z.string(),
  /** The slug in that language (the default language's slug when it was not translated). */
  slug: Slug,
  /** Site path: `/about` in the default language, `/en/about` in others; `/` and `/en` for the home page. */
  path: z.string(),
  title: z.string(),
  noindex: z.boolean(),
  publishedAt: Timestamp,
  updatedAt: Timestamp
})
export type PublishedPageSummary = z.infer<typeof PublishedPageSummary>

/**
 * A site path: starts with `/`, no host, no query or fragment, no `..`. Stored without a trailing slash. Written as
 * visitors see it (`/café`), so no `%` codes: a site build decodes paths and could not match an encoded one. The
 * paths part's (decision 0012): redirects (the website module) and turning a module off (`redirectItemsTo`) take it.
 */
export const RedirectPath = z.string().trim().min(1).max(500)
  .regex(/^\/[^\s?#%]*$/, 'A path starting with /, without spaces, ?, # or %')
  .refine(path => !path.split('/').includes('..'), 'No .. in paths')
  .transform(path => (path.length > 1 ? path.replace(/\/+$/, '') : path))

/** Where a redirect goes: a site path or a full http(s) URL. */
export const RedirectTarget = z.union([RedirectPath, z.url({ protocol: /^https?$/ }).max(2000)])
