import * as z from 'zod'
import { Id, Slug, Timestamp } from '../../../platform/common'

/** One published page in one of the site's visible languages (a page in three languages is three summaries). */
export const PublicPageSummary = z.object({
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
export type PublicPageSummary = z.infer<typeof PublicPageSummary>
