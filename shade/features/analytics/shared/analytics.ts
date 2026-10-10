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
  referrer: z.string().max(2000).optional()
})
export type AnalyticsHit = z.infer<typeof AnalyticsHit>

export const AnalyticsQuery = z.object({
  /** How many days back, today included. */
  days: z.coerce.number().int().refine(days => [7, 30, 90].includes(days), 'One of 7, 30 or 90').default(30)
})

export interface AnalyticsReport {
  enabled: boolean
  days: number
  totals: { views: number, visitors: number }
  /** Every day of the period, oldest first, zeros included. */
  daily: { day: string, views: number, visitors: number }[]
  pages: { path: string, views: number, visitors: number }[]
  referrers: { host: string, views: number }[]
}
