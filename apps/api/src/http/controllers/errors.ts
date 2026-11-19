import { forbidden, getAlertRules, listAlerts, listErrors, listFailedEventDeliveries, pluginHasAdminPart, reportPluginPartError, reportSiteError, resendFailedEventDelivery, setErrorResolved, updateAlertRules } from '@shadestack/core/services'
import { LIMITS } from '../limits.ts'
import { ErrorListQuery, EventDeliveriesQuery, PluginPartErrorInput, ResolveErrorInput, SITE_ERROR_BODY_LIMIT, SiteErrorInput, UpdateAlertRulesInput } from '@shadestack/core/schema'
import type { MiddlewareHandler } from 'hono'
import { baseContext } from '../context.ts'
import { limitBody } from '../middleware/body-limit.ts'
import { originGuard, siteRule } from '../middleware/origin.ts'
import { applyRateLimit } from '../middleware/protection.ts'
import type { AppEnv, Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/** The error log and security alerts (routes/api.ts: /api/errors; decision 0019). Admins only (`errors.read`). */
export const index = async (c: Ctx) => c.json(await listErrors(c.var.ctx, query(c, ErrorListQuery)))
export const resolve = async (c: Ctx) => c.json(await setErrorResolved(c.var.ctx, param(c, 'id'), await body(c, ResolveErrorInput)))
export const alerts = async (c: Ctx) => c.json(await listAlerts(c.var.ctx))
export const alertRules = async (c: Ctx) => c.json(await getAlertRules(c.var.ctx))
export const updateRules = async (c: Ctx) => c.json(await updateAlertRules(c.var.ctx, await body(c, UpdateAlertRulesInput)))
/** The event bus's deliveries that gave up (decision 0051 point 4): `errors.read`; sent again with `errors.manage`. Answers 204. */
export const deliveries = async (c: Ctx) => c.json(await listFailedEventDeliveries(c.var.ctx, query(c, EventDeliveriesQuery).page))
export async function resendDelivery(c: Ctx) {
  await resendFailedEventDelivery(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/** The error endpoints' own small size limit (16 KB), instead of the default one. */
export const reportLimit = limitBody(SITE_ERROR_BODY_LIMIT, 'api.errors.errorReportTooLarge', 'An error report is at most 16 KB')

/**
 * Only the site's own pages report errors (`siteRule`): a request whose `Origin` is not the Site URL's origin, or that
 * has none, is refused before anything is read.
 */
export const siteOrigin: MiddlewareHandler<AppEnv> = originGuard(siteRule, () => forbidden({ key: 'api.errors.errorReportsFromSiteOnly' }, 'Error reports are taken from the site only'))

/** A browser error from the site (routes/account.ts: POST /api/v1/account/errors; no session). Answers 204. */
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
  await applyRateLimit(c, { ...LIMITS.pluginPartErrors, key: { account } })
  return next()
}

/**
 * A plugin's dashboard widget, entry panel or settings section failed in the admin (routes/api.ts:
 * POST /api/errors/plugin-parts; decision 0009): any signed-in editor, for a part an installed plugin has. Answers 204.
 */
export async function reportPart(c: Ctx) {
  await reportPluginPartError(c.var.ctx, await body(c, PluginPartErrorInput), pluginHasAdminPart)
  return c.body(null, 204)
}
