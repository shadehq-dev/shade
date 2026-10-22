import { backgroundWorkStatus, getAlertRules, listAlerts, listErrors, pluginHasAdminPart, reportPluginPartError, reportSiteError, setErrorResolved, updateAlertRules, validation } from '@shadestack/core/services'
import { ErrorListQuery, PluginPartErrorInput, ResolveErrorInput, SITE_ERROR_BODY_LIMIT, SiteErrorInput, UpdateAlertRulesInput } from '@shadestack/core/schema'
import { bodyLimit } from 'hono/body-limit'
import type { MiddlewareHandler } from 'hono'
import { baseContext } from '../context'
import { applyRateLimit } from '../middleware/protection'
import type { AppEnv, Ctx } from '../env'
import { body, param, query } from '../input'

/** The error log and security alerts (routes/api.ts: /api/errors; decision 0019). Admins only (`errors.read`). */
export const index = async (c: Ctx) => c.json(await listErrors(c.var.ctx, query(c, ErrorListQuery)))
export const resolve = async (c: Ctx) => c.json(await setErrorResolved(c.var.ctx, param(c, 'id'), await body(c, ResolveErrorInput)))
export const alerts = async (c: Ctx) => c.json(await listAlerts(c.var.ctx))
export const alertRules = async (c: Ctx) => c.json(await getAlertRules(c.var.ctx))
export const updateRules = async (c: Ctx) => c.json(await updateAlertRules(c.var.ctx, await body(c, UpdateAlertRulesInput)))
/**
 * Whether background work runs (decision 0002 point 3): the admin's error on every screen when no worker heartbeat
 * came in for two minutes. Any signed-in team member; the details for admins. Never an error on `all`.
 */
export const backgroundWork = async (c: Ctx) => c.json(await backgroundWorkStatus(c.var.ctx, { here: c.var.runtime.config.runsBackground }))

/** The error endpoints' own small size limit (16 KB), instead of the default one. */
export const reportLimit: MiddlewareHandler<AppEnv> = bodyLimit({
  maxSize: SITE_ERROR_BODY_LIMIT,
  onError: () => {
    throw validation('An error report is at most 16 KB')
  }
})

/**
 * Only the site's own pages report errors: a request whose `Origin` is not the Site URL's origin (or that has none,
 * which browsers always send on a cross-origin POST) is refused before anything is read.
 */
export const siteOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const origin = c.req.header('origin')
  const site = await c.var.runtime.siteOrigin().catch(() => null)
  if (!origin || !site || origin !== site) return c.json({ error: { code: 'FORBIDDEN', message: 'Error reports are taken from the site only' } }, 403)
  return next()
}

/** A browser error from the site (routes/visitor.ts: POST /api/v1/visitor/errors; no session). Answers 204. */
export async function report(c: Ctx) {
  await reportSiteError(baseContext(c.var.runtime, 'api'), await body(c, SiteErrorInput))
  return c.body(null, 204)
}

/**
 * Reports from plugins' admin parts, per signed-in account: 30 in ten minutes. A part that fails is reported once
 * per screen it is on; more than that is a loop, or someone filling the log. Without a session the service answers 401.
 */
export const partLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const account = c.var.ctx.actor?.id
  if (!account) return next()
  return (await applyRateLimit(c, { limit: 30, windowMs: 10 * 60_000, key: { account }, name: 'errors.plugin-part' })) ?? next()
}

/**
 * A plugin's dashboard widget, entry panel or settings section failed in the admin (routes/api.ts:
 * POST /api/errors/plugin-parts; decision 0009): any signed-in editor, for a part an installed plugin has. Answers 204.
 */
export async function reportPart(c: Ctx) {
  await reportPluginPartError(c.var.ctx, await body(c, PluginPartErrorInput), pluginHasAdminPart)
  return c.body(null, 204)
}
