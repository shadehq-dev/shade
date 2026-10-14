import { createAnalyticsSite, deleteAnalyticsSite, getAnalytics, listAnalyticsSites, recordHit, updateAnalyticsSettings } from '@shadecms/shade/core'
import { AnalyticsHit, AnalyticsQuery, AnalyticsSettings, CreateAnalyticsSiteInput } from '@shadecms/shade/schema'
import { baseContext } from '../context'
import type { Ctx } from '../env'
import { body, param, query } from '../input'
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
    // Another site's hits count only from its own origin (decision 0041).
    await recordHit(baseContext(c.var.runtime, 'api'), parsed.data, { ip, userAgent, origin: c.req.header('origin') ?? null })
  }
  return c.body(null, 204)
}

/** Other sites whose page views SHADE counts (routes/api.ts: /api/analytics/sites; decision 0041). */
export const sites = async (c: Ctx) => c.json(await listAnalyticsSites(c.var.ctx))
export const storeSite = async (c: Ctx) => c.json(await createAnalyticsSite(c.var.ctx, await body(c, CreateAnalyticsSiteInput)), 201)
export async function destroySite(c: Ctx) {
  await deleteAnalyticsSite(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/**
 * The script other sites include (decision 0041): it reads its own key (`data-site`) and address, and sends each page
 * view the way SHADE's own site does: a beacon as text, no cookies, nothing when the browser asks not to be tracked.
 */
const SCRIPT = `(() => {
  const script = document.currentScript
  if (!script || navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return
  const site = script.dataset.site
  const api = new URL(script.src).origin
  const send = () => {
    const body = JSON.stringify({ path: location.pathname, referrer: document.referrer || undefined, site })
    navigator.sendBeacon && navigator.sendBeacon(api + '/api/v1/visitor/analytics/hit', new Blob([body], { type: 'text/plain' }))
  }
  send()
  // Sites that change pages without loading them (single-page apps) count each new address too.
  let last = location.pathname
  const check = () => { if (location.pathname !== last) { last = location.pathname; send() } }
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name]
    history[name] = function (...args) { const result = original.apply(this, args); check(); return result }
  }
  addEventListener('popstate', check)
})()
`

export function script(c: Ctx) {
  return c.body(SCRIPT, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600' })
}
