import { isShadeError, openBreakerIn, recordPermissionRefusal, refusedAction, refusedModule, refusedReason, type ServiceContext } from '@shadestack/core/services'
import { isMaintenanceRefusal, MAINTENANCE_RETRY_AFTER_S } from '@shadestack/core/installed'
import type { ApiErrorBody, ErrorCode } from '@shadestack/core/schema'
import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { routePath } from 'hono/route'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AppEnv } from './env.ts'
import { log } from '@shadestack/core/services'
import { baseContext } from './context.ts'

/** HTTP status for each ShadeError code. */
export const ERROR_STATUS: Record<ErrorCode, ContentfulStatusCode> = {
  VALIDATION: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  UNAVAILABLE: 503
}

/**
 * App-wide error handler: ShadeError → status + `ApiErrorBody`; Hono's HTTPException (body limit,
 * malformed JSON) keeps its status; anything else is logged with the request id, recorded in the error log (decision
 * 0018: the request's id, method and path, never its query string, body, headers or address) and answered with a
 * generic 500 — never a stack trace. UNAVAILABLE (503, the server too busy, such as too many passwords waiting to be
 * checked) is the server's doing too: answered with its message and recorded the same way. A permission refusal
 * (`assertCan`) is counted for the actor, for the surge alert; a module acting as itself is counted for the module
 * instead, for the module refusal alert (decision 0011). None of it is waited for (all never throw): a slow or broken
 * database must not hold up the answer.
 *
 * An outside service's open breaker (decision 0018 point 13.7), thrown as such or as a service's UNAVAILABLE around it, is
 * answered 503 with `Retry-After` until the breaker's next try, and recorded nowhere: the breaker is doing its job.
 */
/** When an UNAVAILABLE (503) was last reported: a flood of them is reported once a few seconds, not once a request. */
let unavailableReportedAt = 0
const UNAVAILABLE_REPORT_INTERVAL_MS = 5000

/** For tests: the next UNAVAILABLE is reported again. */
export function resetUnavailableReports(): void {
  unavailableReportedAt = 0
}

export const onError: ErrorHandler<AppEnv> = (error, c) => {
  const runtime = c.get('runtime') as AppEnv['Variables']['runtime'] | undefined
  const report = () => {
    // The request's id is on the line (its async context); the route is its pattern, never the path with its ids.
    log.error('request failed', { method: c.req.method, route: routePath(c), error })
    // A module route's error is the module's, counted in its health (decision 0013 point 19).
    const plugin = c.var.moduleAnswer?.plugin ?? null
    void runtime?.reportError({ source: 'api', plugin, error, request: { id: c.var.requestId ?? null, method: c.req.method, path: c.req.path } })
  }
  const open = openBreakerIn(error)
  if (open && (!isShadeError(error) || error.code === 'UNAVAILABLE')) {
    c.header('Retry-After', String(Math.max(1, Math.ceil((open.retryAt! - Date.now()) / 1000))))
    const keyed = isShadeError(error) && error.key ? { key: error.key, ...(error.params ? { params: error.params } : {}) } : { key: 'common.errors.outsideServiceOpen', params: { host: open.target } }
    return c.json({ error: { code: 'UNAVAILABLE', message: error.message, ...keyed } } satisfies ApiErrorBody, 503)
  }
  if (isShadeError(error)) {
    if (error.code === 'UNAVAILABLE' && isMaintenanceRefusal(error)) {
      // Maintenance mode (decision 0004 point 14): chosen by an admin, so nothing to report; clients come back in two minutes.
      c.header('Retry-After', String(MAINTENANCE_RETRY_AFTER_S))
    } else if (error.code === 'UNAVAILABLE') {
      // Reported at most once per interval: during the flood that causes them, a write per refused request would only
      // add load on the database.
      const now = Date.now()
      if (now - unavailableReportedAt >= UNAVAILABLE_REPORT_INTERVAL_MS) {
        unavailableReportedAt = now
        report()
      }
      c.header('Retry-After', '5')
    }
    const action = refusedAction(error)
    const plugin = refusedModule(error)
    const ctx = c.get('ctx') as ServiceContext | undefined
    const actor = ctx?.actor
    const reason = refusedReason(error)
    const via = ctx?.via ?? 'api'
    // Recorded on the runtime's own database, never the request's transaction, so a refusal that rolls the request
    // back is still counted, and audited once an hour (decision 0018 point 6).
    // A module acting as itself is no account (decision 0011): anyone on the internet can make a public route try what
    // its uses leave out, so it is recorded for its own alert, never for the accounts' one.
    if (action && plugin && runtime) void recordPermissionRefusal(baseContext(runtime, via), { kind: 'package', plugin, action, reason, via })
    // A program's token is no account either (decision 0006 point 2): it holds only what its declaration uses.
    else if (action && actor && actor.role !== 'package' && actor.role !== 'program' && runtime) void recordPermissionRefusal(baseContext(runtime, via), { kind: 'permission', actor, action, reason, via })
    const body: ApiErrorBody = {
      error: {
        code: error.code,
        message: error.message,
        // By key too (decision 0003 point 19): the admin shows it in the editor's language, other clients read the message.
        ...(error.key ? { key: error.key, ...(error.params ? { params: error.params } : {}) } : {}),
        ...(error.issues ? { issues: error.issues } : {})
      }
    }
    return c.json(body, ERROR_STATUS[error.code])
  }
  if (error instanceof HTTPException) return error.getResponse()
  report()
  return c.json({ error: { code: 'INTERNAL', message: 'Internal server error', key: 'common.errors.internal' } } satisfies ApiErrorBody, 500)
}
