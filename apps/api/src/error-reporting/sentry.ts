import { randomUUID } from 'node:crypto'
import { SHADE_VERSION, type ErrorReporter, type ReportedError, throughBreaker } from '@shadestack/core/services'
import type { Config, SentryDsn } from '../config.ts'

/*
 * The error reporting port's sender (decision 0019 point 11.5): one Sentry envelope with one `event` item, posted with
 * `fetch` to a Sentry-compatible endpoint (a self-hosted GlitchTip or Sentry) the operator named in
 * SHADE_ERROR_REPORTING_DSN. No Sentry package. Only the scrubbed fields of the error group go: name, message, stack,
 * source, plugin, request id and version, and the container role; no user, request, server name or breadcrumbs.
 */

/** How long one send may take. */
export const SENTRY_TIMEOUT_MS = 5000
/** Sends in flight at once; a burst of errors beyond it is dropped rather than queued. */
const MAX_IN_FLIGHT = 10

export interface SentrySenderOptions {
  dsn: SentryDsn
  /** The container role (`SHADE_API_ROLE`), a tag. */
  role: string
  environment?: string | null
  fetch?: typeof fetch
  now?: () => Date
}

interface StackFrame {
  function?: string
  filename: string
  lineno: number
  colno: number
}

const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/

/**
 * The frames of a V8 stack (`at fn (file:1:2)`, `at file:1:2`), oldest call first as Sentry wants them; null when the
 * stack is in another format (Firefox, Safari) or has no frame, and then it goes as text in `extra`.
 */
export function stackFrames(stack: string): StackFrame[] | null {
  const lines = stack.split('\n').filter(line => line.trim().startsWith('at '))
  const frames: StackFrame[] = []
  for (const line of lines) {
    const match = V8_FRAME.exec(line)
    if (!match) return null
    frames.push({ ...(match[1] ? { function: match[1] } : {}), filename: match[2]!, lineno: Number(match[3]), colno: Number(match[4]) })
  }
  return frames.length ? frames.reverse() : null
}

/** The event of one error: what Sentry shows as an issue's occurrence. */
export function sentryEvent(error: ReportedError, options: { eventId: string, role: string, environment?: string | null, now: Date }): Record<string, unknown> {
  const frames = error.stack ? stackFrames(error.stack) : null
  return {
    event_id: options.eventId,
    timestamp: options.now.getTime() / 1000,
    platform: 'node',
    // Sentry's levels include both of the error log's (decision 0019 point 11.6).
    level: error.level,
    // A site's error carries its build's release; the rest SHADE's version.
    release: error.release ?? `shade@${error.version}`,
    ...(options.environment ? { environment: options.environment } : {}),
    exception: { values: [{ type: error.name, value: error.message, ...(frames ? { stacktrace: { frames } } : {}) }] },
    tags: {
      source: error.source,
      ...(error.plugin ? { plugin: error.plugin } : {}),
      role: options.role,
      ...(error.requestId ? { request_id: error.requestId } : {})
    },
    ...(error.stack && !frames ? { extra: { stack: error.stack } } : {})
  }
}

/** The envelope: a header line, the item's header line and the event, newline-separated JSON. */
export function sentryEnvelope(event: Record<string, unknown>, sentAt: Date): string {
  return [
    JSON.stringify({ event_id: event.event_id, sent_at: sentAt.toISOString() }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(event)
  ].join('\n') + '\n'
}

/** The sending half of the port: posts one envelope, throws when the endpoint does not take it. */
export function createSentrySender(options: SentrySenderOptions): (error: ReportedError) => Promise<void> {
  const doFetch = options.fetch ?? fetch
  const clock = options.now ?? (() => new Date())
  let inFlight = 0
  return async (error) => {
    if (inFlight >= MAX_IN_FLIGHT) throw new Error(`more than ${MAX_IN_FLIGHT} error reports are waiting for the endpoint: this one is dropped`)
    inFlight += 1
    try {
      const now = clock()
      const event = sentryEvent(error, { eventId: randomUUID().replaceAll('-', ''), role: options.role, environment: options.environment ?? null, now })
      // Through the `errors` breaker for the endpoint's host (decision 0019 point 13): a down endpoint is not waited for each time.
      const response = await throughBreaker('errors', options.dsn.envelopeUrl, () => doFetch(options.dsn.envelopeUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-sentry-envelope',
          'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${options.dsn.key}, sentry_client=shade/${SHADE_VERSION}`
        },
        body: sentryEnvelope(event, now),
        // Never follow a redirect to somewhere the operator did not name.
        redirect: 'error',
        signal: AbortSignal.timeout(SENTRY_TIMEOUT_MS)
      }), { timeoutMs: SENTRY_TIMEOUT_MS })
      // The body is not read: it holds nothing we need, and an error page could be anything.
      void response.body?.cancel().catch(() => undefined)
      if (!response.ok) throw new Error(`the error reporting endpoint answered ${response.status}`)
    } finally {
      inFlight -= 1
    }
  }
}

/** The port the runtime puts on every context, from the settings. */
export function createErrorReporter(config: Pick<Config, 'errorReporting' | 'SHADE_API_ROLE'>, fetchImpl?: typeof fetch): ErrorReporter {
  const { dsn, site, environment } = config.errorReporting
  return {
    browserErrors: site,
    ...(dsn ? { send: createSentrySender({ dsn, role: config.SHADE_API_ROLE, environment, ...(fetchImpl ? { fetch: fetchImpl } : {}) }) } : {})
  }
}
