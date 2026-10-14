import { getAnalytics, recordHit, updateAnalyticsSettings } from '@shadecms/shade/core'
import { AnalyticsHit, AnalyticsQuery, AnalyticsSettings } from '@shadecms/shade/schema'
import { baseContext } from '../context'
import type { Ctx } from '../env'
import { body, query } from '../input'
import { requestMeta } from '../middleware/auth'

/** The site's page views (routes/api.ts: /api/analytics; decision 0012). */
export const index = async (c: Ctx) => c.json(await getAnalytics(c.var.ctx, query(c, AnalyticsQuery)))
export const updateSettings = async (c: Ctx) => c.json(await updateAnalyticsSettings(c.var.ctx, await body(c, AnalyticsSettings)))

/**
 * A page view (routes/visitor.ts). Sent with sendBeacon as text, so no CORS preflight. Answers 204 whatever the body
 * (a malformed one is ignored, not an error); 429 only when rate-limited.
 */
export async function hit(c: Ctx) {
  let sent: unknown = null
  try {
    sent = JSON.parse(await c.req.text())
  } catch {
    // Not JSON: nothing to count.
  }
  const parsed = AnalyticsHit.safeParse(sent)
  if (parsed.success) {
    const { ip, userAgent } = requestMeta(c)
    await recordHit(baseContext(c.var.runtime, 'api'), parsed.data, { ip, userAgent })
  }
  return c.body(null, 204)
}
