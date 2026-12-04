import { isMaintenanceForced, isMaintenanceOn, maintenanceRefusal } from '@shadestack/core/installed'
import { can } from '@shadestack/core/permissions'
import type { ServiceContext } from '@shadestack/core/services'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from '../env.ts'

/*
 * Maintenance mode's gate (decision 0004 points 14.2, 14.3 and 14.7). While it is on, only these are served:
 * - always: `/health`, `/health/live`, `/.well-known/security.txt` and `/api/v1/openapi.json`;
 * - the content API's reads (`GET /api/v1/content/*`), so frontends that render per request stay up;
 * - the admin's own files and the uploads (reads), so the admin can show the "back soon" screen;
 * - the team's API for team members whose role has `maintenance.manage` (the admin role), and the sign-in routes for
 *   everyone (`allowTeamMember`, after the session is read), so an admin can sign in and a team member can sign out.
 * Everything else is refused: the account API with the modules' public and user routes (a payment webhook among them)
 * (`refuseVisitors`, after CORS so a page can read the answer), every token (the data API, the content API's other
 * methods, MCP, automation tokens on the team's API, a module's token routes). Requests in flight finish.
 *
 * With `SHADE_MAINTENANCE=true` there is no database: only the always-open routes and the files are served.
 * The refusal: 503 `UNAVAILABLE`, key `api.errors.maintenance`, `Retry-After: 120` and the admin's message
 * (http/errors.ts sets the header).
 */

const ALWAYS_OPEN = new Set(['/health', '/health/live', '/.well-known/security.txt', '/api/v1/openapi.json'])

/** What the app-wide gate does with a request: serve it, refuse it, or leave it to the account API or the team's API. */
export type MaintenancePass = 'open' | 'closed' | 'visitor' | 'team'

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)

/** Where a request stands while maintenance is on (pure, for the gate and its tests). */
export function maintenancePass(request: { method: string, path: string, token: boolean }, forced: boolean): MaintenancePass {
  const { method, path, token } = request
  const read = method === 'GET' || method === 'HEAD'
  if (ALWAYS_OPEN.has(path)) return 'open'
  if (!under(path, '/api')) return read ? 'open' : 'closed'
  if (forced) return 'closed'
  if (under(path, '/api/v1/account')) return 'visitor'
  if (under(path, '/api/v1/content')) return read ? 'open' : 'closed'
  if (token || under(path, '/api/v1') || under(path, '/api/mcp')) return 'closed'
  return 'team'
}

/** The app-wide gate, next to the start-up gate (bootstrap/app.ts). */
export function maintenanceGate(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!isMaintenanceOn()) return next()
    const pass = maintenancePass({ method: c.req.method, path: c.req.path, token: c.req.header('authorization') !== undefined }, isMaintenanceForced())
    if (pass === 'closed') throw maintenanceRefusal()
    await next()
  }
}

/** The account API's gate (routes/account.ts), after CORS: every route refused, the browser's preflight answered. */
export function refuseVisitors(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (isMaintenanceOn() && c.req.method !== 'OPTIONS') throw maintenanceRefusal()
    await next()
  }
}

/**
 * The team's API, once the session is read (http/middleware/auth.ts): the sign-in routes for everyone, but
 * `/api/auth/me` only signed out (it says "signed out") or for `maintenance.manage` (a team member who signed in learns
 * there that the admin is closed); the rest only for `maintenance.manage`.
 */
export function allowTeamMember(ctx: ServiceContext, path: string): void {
  if (!isMaintenanceOn()) return
  if (isMaintenanceForced()) throw maintenanceRefusal()
  if (under(path, '/api/auth') && (path !== '/api/auth/me' || !ctx.actor)) return
  if (!can(ctx.actor, 'maintenance.manage')) throw maintenanceRefusal()
}
