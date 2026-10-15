import { deployFrontends } from './frontends'
import { eq } from 'drizzle-orm'
import { postWebhook } from '../../../platform/webhooks'
import { tables, type Database } from '../../../platform/db'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { readSiteSettings } from '../../settings/server/settings'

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
  /** A steady stream of requests still deploys this long after the first one. Default 120 000 ms. */
  maxWaitMs?: number
  /** Injected for tests. Defaults to global fetch. */
  fetch?: typeof fetch
  /** Resolves webhook host names (tests). */
  resolve?: (host: string) => Promise<string[]>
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
 * - The wait is capped (`maxWaitMs`, 2 minutes after the first request of a burst) so a constant stream of
 *   edits still deploys.
 * - On fire: read `settings.values.deployWebhookUrl` (row id 1) at that moment. `null` → do nothing
 *   (no log row). Otherwise insert a `deploys` row { status: 'pending', reasons, requestedById: first actor },
 *   `POST` the webhook (10 s timeout via AbortSignal.timeout, no body needed for Coolify),
 *   then update the row: `sent` + `responseStatus` on 2xx, `failed` + `error` otherwise, `finishedAt = now`.
 * - Only one webhook call in flight: a burst that completes while a call is running waits for it,
 *   then fires (never two concurrent deploys).
 * - Never throws out of `request`; errors go to `onError`.
 * - The timer must not keep the process alive (`timer.unref?.()`).
 */
export function createDeployTrigger(options: DeployTriggerOptions): DeployTrigger {
  const { db } = options
  const debounceMs = options.debounceMs ?? 30_000
  const maxWaitMs = Math.max(debounceMs, options.maxWaitMs ?? 120_000)
  const fetchImpl = options.fetch ?? globalThis.fetch
  const onError = options.onError ?? ((error: unknown) => console.error('[deploy] webhook failed', error))

  let reasons: string[] = []
  let actorId: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let firstAt = 0
  /** The webhook call in flight; the next burst waits for it. */
  let running: Promise<void> = Promise.resolve()

  async function call(burst: string[], requestedById: string | null): Promise<void> {
    // Other frontends rebuild too (decision 0041); their outcome is kept on each frontend.
    await deployFrontends(db, fetchImpl, options.resolve)
    const settings = await readSiteSettings(db)
    // Without an own website there is nothing of SHADE's own to rebuild (decision 0042).
    const url = settings.ownSite ? settings.deployWebhookUrl : null
    if (!url) return
    const [row] = await db.insert(tables.deploys).values({ reasons: burst, requestedById }).returning({ id: tables.deploys.id })
    // The site runner's rebuild webhook is the site container, inside the network (deployment.md): only `/rebuild`
    // may be internal; any other address must be public, like a frontend's.
    const result = await postWebhook(url, { allowInternal: 'rebuild', fetch: fetchImpl, ...(options.resolve ? { resolve: options.resolve } : {}) })
    const update: Partial<typeof tables.deploys.$inferInsert> = result.ok
      ? { status: 'sent', responseStatus: result.status }
      : { status: 'failed', responseStatus: result.status, error: result.error }
    await db.update(tables.deploys).set({ ...update, finishedAt: new Date() }).where(eq(tables.deploys.id, row!.id))
    if (update.status === 'failed') onError(new Error(update.error ?? 'Deploy webhook failed'))
  }

  function fire(): Promise<void> {
    if (timer) clearTimeout(timer)
    timer = undefined
    if (!reasons.length) return running
    const burst = reasons
    const requestedById = actorId
    reasons = []
    actorId = null
    firstAt = 0
    running = running.then(() => call(burst, requestedById)).catch(onError)
    return running
  }

  return {
    request(reason, requestedBy) {
      try {
        if (!reasons.includes(reason)) reasons.push(reason)
        // The system actor (CLI, jobs) is not a user row.
        actorId ??= requestedBy && requestedBy !== SYSTEM_ACTOR_ID ? requestedBy : null
        const now = Date.now()
        firstAt ||= now
        if (timer) clearTimeout(timer)
        // Debounced, but never later than `maxWaitMs` after the first request of the burst.
        timer = setTimeout(() => void fire(), Math.min(debounceMs, firstAt + maxWaitMs - now))
        timer.unref?.()
      } catch (error) {
        onError(error)
      }
    },
    flush: () => fire()
  }
}
