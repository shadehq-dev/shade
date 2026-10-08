import type { Database } from '../../../platform/db'

/**
 * Asks the hosting platform to rebuild the static site (a Coolify deploy webhook).
 * Services call `ctx.deploy.request(...)` after committing a change that affects the live site.
 */
export interface DeployTrigger {
  /**
   * Requests a rebuild. Returns immediately; never throws into the calling service.
   * @param reason Short human-readable cause, stored in the deploy log (e.g. `publish page "about"`).
   * @param actorId User who caused it, for the log.
   */
  request(reason: string, actorId?: string | null): void
  /** Fires any pending burst now (graceful shutdown, "Deploy now" button). */
  flush(): Promise<void>
}

export interface DeployTriggerOptions {
  db: Database
  /** Quiet period before firing. Default 30 000 ms. */
  debounceMs?: number
  /** Injected for tests. Defaults to global fetch. */
  fetch?: typeof fetch
  /** Where to report webhook failures (they are also stored in `deploys.error`). Default console.error. */
  onError?: (error: unknown) => void
}

/**
 * Creates the process-wide deploy trigger. One instance per CMS process.
 *
 * Behaviour:
 * - **Debounce**: each `request` (re)starts a `debounceMs` timer and appends its reason (deduplicated)
 *   and actor to the pending burst. When the timer fires, exactly **one** webhook call is made for the
 *   whole burst. Publishing ten pages in a minute = one deploy.
 * - Optionally cap the wait (e.g. fire at most 2 minutes after the first request of a burst) so a
 *   constant stream of edits still deploys.
 * - On fire: read `settings.values.deployWebhookUrl` (row id 1) at that moment. `null` → do nothing
 *   (no log row). Otherwise insert a `deploys` row { status: 'pending', reasons, requestedById: first actor },
 *   `POST` the webhook (10 s timeout via AbortSignal.timeout, no body needed for Coolify),
 *   then update the row: `sent` + `responseStatus` on 2xx, `failed` + `error` otherwise, `finishedAt = now`.
 * - Only one webhook call in flight: a burst that completes while a call is running waits for it,
 *   then fires (never two concurrent deploys).
 * - Never throws out of `request`; errors go to `onError`.
 * - The timer must not keep the process alive (`timer.unref?.()`).
 */
export function createDeployTrigger(_options: DeployTriggerOptions): DeployTrigger {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}
