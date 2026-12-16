import { createHash, timingSafeEqual } from 'node:crypto'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { afterCommit } from '../../../../kernel/context.ts'
import { notFound } from '../../../../kernel/errors.ts'
import { log } from '../../../../kernel/log.ts'
import { EmailRateLimitedError, type EmailEvent } from '../../../../kernel/ports.ts'
import { registerCoreSchedule } from '../../../../kernel/schedules/registry.ts'
import { announceJobs, defineQueue, enqueue } from '../../../../kernel/queue/queue.ts'
import { readProviderSecrets } from '../../../../kernel/providers/index.ts'
import { driverFor, isConfigured, PROVIDER, stored, WEBHOOK_SECRET } from './drivers/chosen.ts'
import { markLogEntry, noteEmailEvent, recordSuppression } from './suppressions.ts'
import { db } from './data.ts'

/*
 * Bounces and complaints from Brevo (decision 0013 point 22.1). Its webhook is a hint only: Brevo signs nothing, so SHADE
 * reads the event, the address and the message id from the body, and asks Brevo with its own key whether it happened.
 * A hard bounce or a complaint is confirmed at once, as a queued job (a `429` waits for Brevo's reset time); soft
 * bounces are read together once an hour, and the same hourly run reads the blocked list as a backstop for missed
 * webhooks. What Brevo does not confirm is dropped. The body is never stored.
 */

/** How often a confirmation waits for Brevo's rate limit before it gives up. */
const MAX_WAITS = 5
/** The hourly run looks back to its last run, or this far when it does not know (a first run, a lost cache). */
const LOOK_BACK_MS = 2 * 60 * 60_000
const CHECKED_KEY = 'email:events-checked'

/** Compares the token with the stored one in constant time; NOT_FOUND for a wrong or missing one (the route does not exist for it). */
async function assertToken(ctx: ServiceContext, token: string): Promise<void> {
  const stored = (await readProviderSecrets(ctx, PROVIDER, [WEBHOOK_SECRET]))[WEBHOOK_SECRET]
  const digest = (value: string) => createHash('sha256').update(value).digest()
  if (!stored || !timingSafeEqual(digest(stored), digest(token))) throw notFound()
}

/**
 * The webhook (`POST /api/v1/account/email/events/<token>`): answers at once, whatever the body says. A hard bounce or a
 * complaint is queued for confirmation; a soft bounce waits for the hourly run; anything else is ignored.
 */
export async function handleEmailWebhook(ctx: ServiceContext, token: string, body: unknown): Promise<void> {
  await assertToken(ctx, token)
  const { settings, secrets } = await stored(db(ctx))
  if (settings?.driver !== 'brevo' || !isConfigured(settings, secrets)) return
  const driver = await driverFor(ctx, settings)
  const event = driver.parseEvent?.(body) ?? null
  if (!event) return
  await noteEmailEvent(ctx.cache)
  if (event.kind === 'soft') return
  await enqueue(db(ctx), emailEventsQueue, { event, waits: 0 })
  await afterCommit(ctx, () => announceJobs(ctx))
}

/** Records a confirmed event: the address blocked (or counted), and the log entry of its message moved. */
async function apply(ctx: ServiceContext, event: EmailEvent, now: Date): Promise<void> {
  await recordSuppression(db(ctx), { kind: event.kind, address: event.address, source: 'brevo' }, now)
  if (event.messageId) await markLogEntry(db(ctx), event.messageId, event.kind)
}

/** Confirms one hard bounce or complaint with Brevo, then records it. A `429` comes back after Brevo's reset time. */
export const emailEventsQueue = defineQueue<{ event: EmailEvent, waits: number }>({
  name: 'email.events',
  concurrency: 1,
  retries: 3,
  backoffMs: 60_000,
  timeoutMs: 30_000,
  handle: async (ctx, { event, waits }) => {
    const { settings, secrets } = await stored(db(ctx))
    if (settings?.driver !== 'brevo' || !isConfigured(settings, secrets)) return
    const driver = await driverFor(ctx, settings)
    if (!driver.confirmEvent) return
    const now = new Date()
    try {
      if (await driver.confirmEvent(event, now)) await apply(ctx, event, now)
    } catch (error) {
      if (!(error instanceof EmailRateLimitedError) || waits >= MAX_WAITS) throw error
      // Brevo asks to wait: the same confirmation, once its limit resets.
      await enqueue(db(ctx), emailEventsQueue, { event, waits: waits + 1 }, { runAt: new Date(now.getTime() + error.retryAfterMs) })
      await afterCommit(ctx, () => announceJobs(ctx))
    }
  },
  giveUp: async (_ctx, { event }, error) => {
    log.warn(`could not confirm a ${event.kind} bounce with Brevo: ${error instanceof Error ? error.message : String(error)}`)
  }
})

/**
 * The hourly run (decision 0013 point 22.1): soft bounces since the last run, in one query of Brevo's events, and the
 * blocked list as a backstop for missed webhooks. Two calls an hour, far inside every plan's limits. With SMTP it does
 * nothing.
 */
export async function checkEmailEvents(ctx: ServiceContext, now = new Date()): Promise<number> {
  const { settings, secrets } = await stored(db(ctx))
  if (settings?.driver !== 'brevo' || !isConfigured(settings, secrets)) return 0
  const driver = await driverFor(ctx, settings)
  if (!driver.recentEvents) return 0
  const last = await ctx.cache?.get<number>(CHECKED_KEY)
  const since = new Date(typeof last === 'number' ? Math.max(last, now.getTime() - 24 * 60 * 60_000) : now.getTime() - LOOK_BACK_MS)
  const events = await driver.recentEvents(since, now)
  for (const event of events) await apply(ctx, event, now)
  await ctx.cache?.set(CHECKED_KEY, now.getTime(), 7 * 24 * 60 * 60_000)
  return events.length
}

export const EMAIL_EVENTS_SCHEDULE = {
  name: 'email.events',
  intervalMs: 60 * 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    try {
      await checkEmailEvents(ctx)
    } catch (error) {
      // A 429 or an outage: the next hour looks back to the last good run.
      if (error instanceof EmailRateLimitedError) log.warn('Brevo asked to wait; the bounces are read again next hour')
      else throw error
    }
  }
}

registerCoreSchedule(EMAIL_EVENTS_SCHEDULE)
