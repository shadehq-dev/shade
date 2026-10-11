import { isShadeError } from '@shadecms/shade/core'
import type { ApiErrorBody, ErrorCode } from '@shadecms/shade/schema'
import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AppEnv } from './env'

/** HTTP status for each ShadeError code. */
export const ERROR_STATUS: Record<ErrorCode, ContentfulStatusCode> = {
  VALIDATION: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429
}

/**
 * App-wide error handler: ShadeError → status + `ApiErrorBody`; Hono's HTTPException (body limit,
 * malformed JSON) keeps its status; anything else is logged with the request id and answered with a
 * generic 500 — never a stack trace.
 */
export const onError: ErrorHandler<AppEnv> = (error, c) => {
  if (isShadeError(error)) {
    const body: ApiErrorBody = {
      error: { code: error.code, message: error.message, ...(error.issues ? { issues: error.issues } : {}) }
    }
    return c.json(body, ERROR_STATUS[error.code])
  }
  if (error instanceof HTTPException) return error.getResponse()
  console.error(`[${c.var.requestId ?? '-'}] ${c.req.method} ${c.req.path}`, error)
  return c.json({ error: { code: 'INTERNAL', message: 'Internal server error' } }, 500)
}
