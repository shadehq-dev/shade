import type { ErrorCode, ValidationIssue } from './common'
import type * as z from 'zod'

/**
 * The only error type core services throw on purpose.
 * The API maps `code` to an HTTP status (see apps/api/src/http/errors.ts);
 * anything else that escapes a service is a bug and becomes a 500.
 */
export class ShadeError extends Error {
  override readonly name = 'ShadeError'

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly issues?: ValidationIssue[]
  ) {
    super(message)
  }
}

export function isShadeError(error: unknown): error is ShadeError {
  return error instanceof ShadeError
}

export const notFound = (message = 'Not found') => new ShadeError('NOT_FOUND', message)
export const forbidden = (message = 'Forbidden') => new ShadeError('FORBIDDEN', message)
export const unauthorized = (message = 'Unauthorized') => new ShadeError('UNAUTHORIZED', message)
export const conflict = (message = 'Conflict') => new ShadeError('CONFLICT', message)
/** RATE_LIMITED (429): too many requests from this caller; the API sets when to try again (`Retry-After`). */
export const rateLimited = (message = 'Too many requests. Try again later.') => new ShadeError('RATE_LIMITED', message)
/**
 * UNAVAILABLE (503): too busy for this request just now, try again shortly. Unlike the other codes it is the server's
 * doing, not the caller's, so the API records it in the error log (decision 0019).
 */
export const serviceUnavailable = (message = 'Service unavailable') => new ShadeError('UNAVAILABLE', message)

const REFUSED = Symbol('refused action')
const REFUSED_PLUGIN = Symbol('refused plugin')

/**
 * FORBIDDEN for an actor whose role lacks `action` (thrown by `assertCan`). It carries the action, so the API can
 * count permission refusals per actor (decision 0019), and the plugin when a plugin acting as itself was refused, so
 * they are counted per plugin (decision 0008); other FORBIDDEN errors carry none.
 */
export function permissionRefused(action: string, message: string, plugin?: string): ShadeError {
  return Object.assign(new ShadeError('FORBIDDEN', message), { [REFUSED]: action, ...(plugin ? { [REFUSED_PLUGIN]: plugin } : {}) })
}

/** The action a permission refusal (`permissionRefused`) refused, or null for any other error. */
export function refusedAction(error: unknown): string | null {
  return isShadeError(error) ? (error as ShadeError & { [REFUSED]?: string })[REFUSED] ?? null : null
}

/** The plugin acting as itself that a permission refusal refused, or null (an account, or any other error). */
export function refusedPlugin(error: unknown): string | null {
  return isShadeError(error) ? (error as ShadeError & { [REFUSED_PLUGIN]?: string })[REFUSED_PLUGIN] ?? null : null
}
export const validation = (message = 'Invalid input', issues?: ValidationIssue[]) =>
  new ShadeError('VALIDATION', message, issues)

/** Converts a ZodError into a VALIDATION ShadeError with flattened `path`/`message` issues. */
export function fromZodError(error: z.ZodError, message = 'Invalid input'): ShadeError {
  const issues: ValidationIssue[] = error.issues.map(issue => ({
    path: issue.path.map(String).join('.'),
    message: issue.message
  }))
  return validation(message, issues)
}

/**
 * Parses untrusted input with `schema`. Returns the parsed output (defaults applied)
 * or throws a VALIDATION ShadeError. Use at the top of every service and route.
 */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input)
  if (!result.success) throw fromZodError(result.error)
  return result.data
}
