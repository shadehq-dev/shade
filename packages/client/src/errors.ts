/**
 * Reports the site's browser errors to SHADE's error log (decision 0054), where they show on the Errors screen as
 * `site`. Off unless the site turns it on by calling it, once, in the browser:
 *
 * ```ts
 * import { reportErrors } from '@shadestack/client'
 * reportErrors({ visitorUrl: 'https://admin.example.org' })
 * ```
 *
 * - Uncaught errors and unhandled promise rejections are sent to `POST /api/v1/visitor/errors`: the error's name,
 *   message and stack, and the page's path without its query string or hash. Never cookies (`credentials: 'omit'`),
 *   form values or the full address.
 * - At most `maxPerPage` reports per page load (5 by default), each different error once.
 * - SHADE takes them only from the Site URL's origin, and limits how many one address may send.
 *
 * Returns a function that stops reporting.
 */
export function reportErrors(options: ReportErrorsOptions): () => void {
  const target = typeof window === 'undefined' ? null : window
  if (!target || options.enabled === false) return () => {}
  const endpoint = `${options.visitorUrl.replace(/\/+$/, '')}/api/v1/visitor/errors`
  const send = options.fetch ?? target.fetch.bind(target)
  const max = options.maxPerPage ?? 5
  const seen = new Set<string>()

  const report = (error: unknown, fallback: string) => {
    if (seen.size >= max) return
    const { name, message, stack } = describe(error, fallback)
    const key = `${name}:${message}`
    if (seen.has(key)) return
    seen.add(key)
    const body = JSON.stringify({ name: name.slice(0, 100), message: message.slice(0, 1000), ...(stack ? { stack: stack.slice(0, 8000) } : {}), path: target.location.pathname.slice(0, 500) || '/' })
    // `text/plain` keeps it a simple request (no preflight), so `keepalive` delivers it even while the page unloads.
    void send(endpoint, { method: 'POST', body, keepalive: true, credentials: 'omit', headers: { 'content-type': 'text/plain' } }).catch(() => {})
  }
  const onError = (event: ErrorEvent) => report(event.error ?? event.message, event.message || 'Script error')
  const onRejection = (event: PromiseRejectionEvent) => report(event.reason, 'Unhandled promise rejection')
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  return () => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
  }
}

export interface ReportErrorsOptions {
  /** Where visitors reach SHADE (its `/api/v1/visitor` routes): SHADE's public address. */
  visitorUrl: string
  /** `false` turns reporting off (for instance outside production); calling `reportErrors` turns it on. */
  enabled?: boolean
  /** At most this many reports per page load. */
  maxPerPage?: number
  /** For tests: what sends the report. */
  fetch?: typeof fetch
}

function describe(error: unknown, fallback: string): { name: string, message: string, stack: string | null } {
  if (error instanceof Error) return { name: error.name || 'Error', message: error.message || fallback, stack: error.stack ?? null }
  if (typeof error === 'string' && error) return { name: 'Error', message: error, stack: null }
  return { name: 'Error', message: fallback, stack: null }
}
