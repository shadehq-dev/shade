import * as z from 'zod'

/*
 * Site analytics (decision 0012): page views, visitors per day and where they came from, counted by SHADE itself.
 * No cookies, no IP addresses, nothing sent to another company, so no cookie banner is needed for it.
 */

export const AnalyticsSettings = z.object({ enabled: z.boolean() })
export type AnalyticsSettings = z.infer<typeof AnalyticsSettings>

/** What the site's script sends for one page view. Untrusted. */
export const AnalyticsHit = z.object({
  /** The page's path, without query or fragment. */
  path: z.string().max(500),
  /** `document.referrer`, if any. */
  referrer: z.string().max(2000).optional(),
  /** Another site's key (decision 0041); SHADE's own site sends none. */
  site: z.string().max(64).optional()
})
export type AnalyticsHit = z.infer<typeof AnalyticsHit>

export const AnalyticsQuery = z.object({
  /** How many days back, today included. */
  days: z.coerce.number().int().refine(days => [7, 30, 90].includes(days), 'One of 7, 30 or 90').default(30),
  /** A registered site's id (decision 0041); SHADE's own site when missing. */
  site: z.uuid().optional()
})

/** Another site whose page views SHADE counts (decision 0041). */
export interface AnalyticsSite {
  id: string
  name: string
  origin: string
  key: string
  /** The tag to paste into the site's pages. */
  snippet: string
  createdAt: string
  lastHitAt: string | null
}

export const CreateAnalyticsSiteInput = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  /** The site's address; only its origin is kept. */
  address: z.url({ protocol: /^https?$/, message: 'Use an address such as https://www.example.com' }).max(500)
})
export type CreateAnalyticsSiteInput = z.infer<typeof CreateAnalyticsSiteInput>

export interface AnalyticsReport {
  /** The registered site shown, or null for SHADE's own site. */
  site: { id: string, name: string } | null
  enabled: boolean
  days: number
  totals: { views: number, visitors: number }
  /** Every day of the period, oldest first, zeros included. */
  daily: { day: string, views: number, visitors: number }[]
  pages: { path: string, views: number, visitors: number }[]
  referrers: { host: string, views: number }[]
}
