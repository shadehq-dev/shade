import { apiErrorOf } from './api-error.ts'

/** Calls that answer 401 as part of signing in, or that read the session themselves (useSession). */
const OWN_SESSION_CALLS = new Set(['/api/auth/login', '/api/auth/two-factor', '/api/auth/me'])

/** Whether a request goes to SHADE's own API and is not one of the calls that answer 401 as part of signing in. */
export function isSessionCall(request: string): boolean {
  if (!request.startsWith('/api/')) return false
  return !OWN_SESSION_CALLS.has(request.split('?')[0]!)
}

/**
 * Whether a failed call means the session is gone (401 "Unauthorized" or "Sign in first"), as opposed to a 401 that
 * says something else (a wrong password or code).
 */
export function sessionEndedBy(error: unknown): boolean {
  if ((error as { statusCode?: number } | null)?.statusCode !== 401) return false
  const key = apiErrorOf(error)?.key
  return key === 'common.errors.unauthorized' || key === 'common.errors.signInFirst'
}
