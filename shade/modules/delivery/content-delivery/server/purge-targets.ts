import { requiredFilesPort } from '../../../../kernel/service-ports.ts'
import { asc, eq, sql } from 'drizzle-orm'
import * as z from 'zod'
import { inTransaction, type ServiceContext, withDb } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { INVALID_INPUT, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import type { OutboundSeams } from '../../../../kernel/outbound.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { openSealed } from '../../../../kernel/vault.ts'
import { recordError } from '../../../errors/errors/server/index.ts'
import { defineEvent, emitEvent, subscribe, recordAudit, recordAuditAlone } from '../../../../kernel/events/index.ts'
import { announceJobs, defineQueue, enqueue } from '../../../../kernel/queue/queue.ts'
import { readSiteSettings } from '../../../settings/settings/server/index.ts'
import { generateWebhookSecret } from '../../../../kernel/post-webhook.ts'
import { isCdnDriver, PurgeTargetInput, ROUTES_CACHE_TAG, TEST_CACHE_TAG, type PurgeError, type PurgeFront, type PurgeOutcome, type PurgeTarget, type PurgeTargetCreated } from '../shared/purge-targets.ts'
import { frontends as frontendsTable } from './frontends.sql.ts'
import { PURGE_DRIVERS, type PurgeRequest, type PurgeResult } from './purge/index.ts'
import { purgeTargets, type PendingPurge } from './purge-targets.sql.ts'
import { db } from './data.ts'

/*
 * Purging frontends' HTTP caches on publish (decision 0016 point 11).
 *
 * - Admins add purge targets under Settings › frontends (`settings.update`, audited as `settings.update`): what the
 *   cache is in front of (`fronts`), a driver with its settings, and a token sealed with the vault and never returned
 *   (a purge webhook gets a signing secret from SHADE, shown once). "Send test purge" purges a tag nothing carries.
 * - Each moment queues a purge of the targets it concerns (`queuePurges`): the rebuild burst those of the API and of
 *   frontends without a build hook (`purgeAfterBurst`); a build that succeeded those of its site or frontend, and a
 *   deleted media file its address on the media's targets, each as a durable subscriber of its event
 *   (`content-delivery.build.succeeded`, `media.file.deleted`; decision 0014, 0002's extension point D5); Clear cache now everything (`clearCachesNow`).
 * - What waits is merged on the target (`pending`) and one `content-delivery.purge` job per target sends it, at most one a
 *   minute (`MIN_GAP_MS`): a later burst merges into the waiting job. Retries after 1, 2 and 4 minutes.
 * - A failure never fails a publish or a build: it is kept on the target (`last_purge_*`, SHADE's word for it) and,
 *   after the last try, goes to the error log as `purge: <name>`; the host's breaker (decision 0018 point 13) raises
 *   the `outside-service` alert when it keeps failing.
 */

type Row = typeof purgeTargets.$inferSelect

/** At most one purge per target in this time (point 11.7). */
export const MIN_GAP_MS = 60_000
/** Tries after the first, waiting 1, 2 and 4 minutes (point 11.7). */
export const PURGE_RETRIES = 3
export const PURGE_BACKOFF_MS = 60_000
/** Addresses kept waiting on one target; past this the target is purged whole instead. */
export const MAX_PENDING_URLS = 2_000

/** SHADE's words for why a purge failed, for the error log (the admin says them from `contentDelivery.purge.errors.*`). */
const ERROR_WORDS: Record<PurgeError, string> = {
  token: 'the CDN refused the token',
  rejected: 'the CDN refused the request',
  limited: 'the CDN asked to wait (rate limit)',
  answered: 'the CDN answered with an error',
  redirect: 'it answered with a redirect, which is never followed',
  internal: 'its address points into the server’s own network',
  unreachable: 'it could not be reached',
  timeout: 'it did not answer within 10 seconds',
  paused: 'SHADE paused calling it after repeated failures',
  secret: 'its token can no longer be read (APP_SECRET changed): add the target again',
  host: 'there is no address to clear everything on: check the Site URL, the frontend or the media address'
}

/** Stand-ins for the network (tests): the drivers' `guardedFetch` seams. */
let seams: OutboundSeams = {}
export function setPurgeSeams(given: OutboundSeams): void {
  seams = given
}

function targetOf(row: Row): PurgeTarget {
  return {
    id: row.id,
    name: row.name,
    fronts: row.fronts as PurgeFront,
    frontendId: row.frontendId,
    driver: row.driver as PurgeTarget['driver'],
    cdnId: row.cdnId,
    url: row.url,
    tokenSaved: !!row.tokenSealed,
    waiting: !!row.pending,
    lastPurge: row.lastPurgeAt ? { at: row.lastPurgeAt.toISOString(), ok: row.lastPurgeOk ?? false, error: (row.lastPurgeError as PurgeError | null) ?? null, status: row.lastPurgeStatus } : null,
    createdAt: row.createdAt.toISOString()
  }
}

/** Every purge target, without its token. Permission `settings.read`. */
export async function listPurgeTargets(ctx: ServiceContext): Promise<PurgeTarget[]> {
  assertCan(ctx.actor, 'settings.read')
  return (await db(ctx).select().from(purgeTargets).orderBy(asc(purgeTargets.name), asc(purgeTargets.createdAt))).map(targetOf)
}

/**
 * Adds a purge target. Permission `settings.update`. VALIDATION for a frontend that isn't listed. A CDN's token
 * is sealed with the vault and never returned; a purge webhook gets a new signing secret, given back this once.
 * Audit `settings.update`.
 */
export async function createPurgeTarget(ctx: ServiceContext, input: z.input<typeof PurgeTargetInput>): Promise<PurgeTargetCreated> {
  assertCan(ctx.actor, 'settings.update')
  const parsed = parseInput(PurgeTargetInput, input)
  if (!ctx.vault) throw new Error('Purge targets need the vault (APP_SECRET) to keep their tokens')
  const frontendId = parsed.fronts === 'frontend' ? normalizeUuid(parsed.frontendId ?? '') : null
  if (parsed.fronts === 'frontend') {
    const [frontend] = frontendId ? await db(ctx).select({ id: frontendsTable.id }).from(frontendsTable).where(eq(frontendsTable.id, frontendId)) : []
    if (!frontend) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'frontendId', message: 'Choose the frontend', key: 'contentDelivery.errors.purgeFrontend' }])
  }
  const secret = parsed.driver === 'webhook' ? generateWebhookSecret() : null
  const token = secret ?? parsed.token!
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [created] = await tx.insert(purgeTargets).values({
      name: parsed.name,
      fronts: parsed.fronts,
      frontendId,
      driver: parsed.driver,
      cdnId: isCdnDriver(parsed.driver) ? parsed.cdnId : null,
      url: parsed.driver === 'webhook' ? parsed.url : null,
      tokenSealed: ctx.vault!.seal(token)
    }).returning()
    await recordAudit(withDb(ctx, tx), ctx, { action: 'settings.update', targetType: 'purge-target', targetId: created!.id, summary: `Added the purge target ${parsed.name} (${parsed.driver}, ${parsed.fronts})` })
    return created!
  })
  return { target: targetOf(row), secret }
}

/** Removes a purge target, with whatever waits on it. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deletePurgeTarget(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [deleted] = key ? await tx.delete(purgeTargets).where(eq(purgeTargets.id, key)).returning() : []
    if (!deleted) throw notFound({ key: 'contentDelivery.errors.purgeTargetNotFound' }, 'Purge target not found')
    await recordAudit(withDb(ctx, tx), ctx, { action: 'settings.update', targetType: 'purge-target', targetId: deleted.id, summary: `Removed the purge target ${deleted.name}` })
  })
}

/**
 * "Send test purge": purges the tag `shade-purge-test`, which nothing carries, at once (not queued), so the token, the
 * zone and the address are checked without clearing anything. The outcome is kept as the target's last purge.
 * Permission `settings.update`. NOT_FOUND. Never throws on the CDN's answer.
 */
export async function testPurgeTarget(ctx: ServiceContext, id: string): Promise<PurgeOutcome> {
  assertCan(ctx.actor, 'settings.update')
  const key = normalizeUuid(id)
  const [row] = key ? await db(ctx).select().from(purgeTargets).where(eq(purgeTargets.id, key)) : []
  if (!row) throw notFound({ key: 'contentDelivery.errors.purgeTargetNotFound' }, 'Purge target not found')
  const result = await send(ctx, row, { hosts: [], tags: [TEST_CACHE_TAG], urls: [] })
  return recordOutcome(db(ctx), row, result, null)
}

/**
 * Clear cache now (point 11.8): every target purged whole at once (the API's by its tag), beside Rebuild now.
 * Permission `rebuild.trigger`. Audit `rebuild.trigger`. How many targets got a purge queued: 0 when none is set, and
 * then nothing is done or audited (the screens say no CDN caches are set).
 */
export async function clearCachesNow(ctx: ServiceContext): Promise<{ targets: number }> {
  assertCan(ctx.actor, 'rebuild.trigger')
  const rows = await db(ctx).select().from(purgeTargets)
  if (!rows.length) return { targets: 0 }
  await recordAuditAlone(ctx, ctx, { action: 'rebuild.trigger', targetType: 'purge-target', summary: `Cleared the caches now (${rows.length} target${rows.length === 1 ? '' : 's'})` })
  return { targets: await queuePurges(ctx, rows, everything, { now: true }) }
}

/** Everything a target is in front of: its host, or the API's tag. */
const everything = (row: Row): PendingPurge => (row.fronts === 'api' ? { tags: [ROUTES_CACHE_TAG] } : { everything: true })

/**
 * The rebuild burst's step (point 11.1): the API's targets (its tag) and those of frontends without a build hook
 * (rendered on request). A site or frontend with a builder waits for its `succeeded` report. Never throws.
 */
export async function purgeAfterBurst(ctx: ServiceContext): Promise<void> {
  const rows = await db(ctx).select({ target: purgeTargets, buildHookUrl: frontendsTable.buildHookUrl })
    .from(purgeTargets).leftJoin(frontendsTable, eq(frontendsTable.id, purgeTargets.frontendId))
  const due = rows.filter(row => row.target.fronts === 'api' || (row.target.fronts === 'frontend' && !row.buildHookUrl)).map(row => row.target)
  await queuePurges(ctx, due, everything)
}

declare module '../../../../kernel/events/shared' {
  interface EventPayloads {
    /** No data: its subject says what was built. */
    'content-delivery.build.succeeded': Record<string, never>
  }
}

// A build that worked (point 11.2; 0002's extension point D5, decision 0014): SHADE's own site (`{ type: 'site' }`) or a
// listed frontend (`{ type: 'frontend', id }`). The caches in front of it are purged; modules may hear it too.
defineEvent({
  name: 'content-delivery.build.succeeded',
  source: 'content-delivery',
  description: 'A build of the site or of a frontend succeeded',
  data: z.strictObject({}),
  external: true
})

/**
 * SHADE's own site was built (point 11.2): its builder reported `succeeded`, so `content-delivery.build.succeeded` is
 * written, and every target in front of the site is purged whole. Called by the module that keeps the site's builds
 * (the website module's report route), with the builder's context. Permission `build.report`.
 */
export async function purgeSiteCaches(ctx: ServiceContext): Promise<void> {
  assertCan(ctx.actor, 'build.report')
  await inTransaction(ctx, tx => emitEvent(tx, 'content-delivery.build.succeeded', { type: 'site', id: 'site' }, {}))
}

// Purged only after a build that worked: earlier, the CDN would fetch the old pages again. Durable: a crash after the
// report still purges.
subscribe('content-delivery.build.succeeded', 'content-delivery.purge', async (ctx, event) => {
  const which = event.subject.type === 'site' ? eq(purgeTargets.fronts, 'site') : eq(purgeTargets.frontendId, event.subject.id)
  await queuePurges(ctx, await db(ctx).select().from(purgeTargets).where(which), everything)
})

// Deleted media files (point 11.3, erasure): their addresses purged on the media's targets.
subscribe('media.file.deleted', 'content-delivery.purge', async (ctx, event) => {
  await queuePurges(ctx, await db(ctx).select().from(purgeTargets).where(eq(purgeTargets.fronts, 'media')), () => ({ urls: [(event.data as { url: string }).url] }))
})

/** `add` merged into what waits (`pending`): too many addresses become everything on the host. */
export function mergePending(pending: PendingPurge | null, add: PendingPurge): PendingPurge {
  const all = !!pending?.everything || !!add.everything
  const tags = [...new Set([...pending?.tags ?? [], ...add.tags ?? []])]
  const urls = [...new Set([...pending?.urls ?? [], ...add.urls ?? []])]
  const whole = all || urls.length > MAX_PENDING_URLS
  return { ...(whole ? { everything: true as const } : {}), ...(tags.length ? { tags } : {}), ...(!whole && urls.length ? { urls } : {}) }
}

/** When a target's next purge may go: now, or a minute after its last one. */
const nextRunAt = (lastPurgeAt: Date | null, now = Date.now()) => new Date(Math.max(now, (lastPurgeAt?.getTime() ?? 0) + MIN_GAP_MS))

/**
 * Merges `what` into each target's waiting purge and queues its job (one per target, keyed by its id, so a later
 * burst merges into the job that waits), at the earliest a minute after its last purge; `now` (Clear cache now)
 * sends it at once. Never throws: a purge never fails what asked for it (a failure is logged). How many it queued.
 */
async function queuePurges(ctx: ServiceContext, rows: readonly Row[], what: (row: Row) => PendingPurge, options: { now?: boolean } = {}): Promise<number> {
  let queued = 0
  for (const row of rows) {
    try {
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        const [locked] = await tx.select().from(purgeTargets).where(eq(purgeTargets.id, row.id)).for('update')
        if (!locked) return
        await tx.update(purgeTargets).set({ pending: mergePending(locked.pending, what(locked)), pendingSeq: sql`${purgeTargets.pendingSeq} + 1` }).where(eq(purgeTargets.id, locked.id))
        await enqueue(tx, purgeQueue, { target: locked.id }, { key: locked.id, runAt: options.now ? new Date() : nextRunAt(locked.lastPurgeAt) })
      })
      queued++
    } catch (error) {
      await recordError(ctx, { source: 'api', scope: `purge: ${row.name}`.slice(0, 200), error })
    }
  }
  if (queued) announceJobs(ctx)
  return queued
}

/** The host of what a target is in front of, for "everything on it": the Site URL's, the frontend's or the media's. */
async function hostOf(ctx: ServiceContext, row: Row): Promise<string | null> {
  try {
    if (row.fronts === 'site') return new URL((await readSiteSettings(ctx)).siteUrl).host
    if (row.fronts === 'media') return new URL(requiredFilesPort(ctx).url('purge')).host
    if (row.fronts === 'frontend' && row.frontendId) {
      const [frontend] = await db(ctx).select({ origin: frontendsTable.origin }).from(frontendsTable).where(eq(frontendsTable.id, row.frontendId))
      return frontend ? new URL(frontend.origin).host : null
    }
  } catch {
    return null
  }
  return null
}

/** What a waiting purge clears, with its host for "everything". */
async function requestOf(ctx: ServiceContext, row: Row, pending: PendingPurge): Promise<PurgeRequest> {
  const host = pending.everything ? await hostOf(ctx, row) : null
  return { hosts: host ? [host] : [], tags: pending.tags ?? [], urls: pending.urls ?? [] }
}

/** One purge through the target's driver, with its token opened from the vault. Never throws. */
async function send(ctx: ServiceContext, row: Row, request: PurgeRequest): Promise<PurgeResult> {
  const token = openSealed(ctx.vault, row.tokenSealed)
  if (!token) return { ok: false, error: 'secret', status: null }
  const driver = PURGE_DRIVERS[row.driver as PurgeTarget['driver']]
  if (!driver) return { ok: false, error: 'rejected', status: null }
  return driver.purge({ cdnId: row.cdnId, url: row.url, token }, request, seams)
}

/**
 * Keeps how a purge went on the target; a purge that worked clears what waits, unless more was merged while it was
 * sent (`seq`: the `pendingSeq` it was sent with; null for a test, which clears nothing).
 */
async function recordOutcome(db: DbOrTx, row: Row, result: PurgeResult, seq: number | null): Promise<PurgeOutcome> {
  const at = new Date()
  const outcome = { lastPurgeAt: at, lastPurgeOk: result.ok, lastPurgeError: result.ok ? null : result.error, lastPurgeStatus: result.status }
  await db.update(purgeTargets).set(outcome).where(eq(purgeTargets.id, row.id))
  if (result.ok && seq !== null) {
    await db.update(purgeTargets).set({ pending: null }).where(sql`${purgeTargets.id} = ${row.id} and ${purgeTargets.pendingSeq} = ${seq}`)
  }
  return { at: at.toISOString(), ok: result.ok, error: result.ok ? null : result.error, status: result.status }
}

/** Puts a failed purge in the error log in SHADE's words, never the CDN's answer. */
async function logFailure(ctx: ServiceContext, row: Row, error: PurgeError): Promise<void> {
  await recordError(ctx, { source: 'api', scope: `purge: ${row.name}`.slice(0, 200), error: new Error(`The purge of ${row.name} did not get through: ${ERROR_WORDS[error]}`) }).catch(() => null)
}

/**
 * The purges' queue (point 11.7): one job per target, run on the worker as the system. Nothing waiting does nothing; a
 * first try within a minute of the last purge waits for the minute (`MIN_GAP_MS`).
 */
export const purgeQueue = defineQueue<{ target: string }>({
  name: 'content-delivery.purge',
  concurrency: 2,
  retries: PURGE_RETRIES,
  backoffMs: PURGE_BACKOFF_MS,
  timeoutMs: 55_000,
  handle: async (ctx, { target }, { attempt, last }) => {
    const [row] = await db(ctx).select().from(purgeTargets).where(eq(purgeTargets.id, target))
    if (!row?.pending) return
    if (attempt === 1 && row.lastPurgeAt && Date.now() - row.lastPurgeAt.getTime() < MIN_GAP_MS) {
      await enqueue(db(ctx), purgeQueue, { target }, { key: target, runAt: nextRunAt(row.lastPurgeAt) })
      announceJobs(ctx)
      return
    }
    const request = await requestOf(ctx, row, row.pending)
    // "Everything" with no host to clear it on would go out empty and read as done: it fails instead.
    const result: PurgeResult = row.pending.everything && !request.hosts.length ? { ok: false, error: 'host', status: null } : await send(ctx, row, request)
    await recordOutcome(db(ctx), row, result, row.pendingSeq)
    if (result.ok) return
    // The host's breaker is open (decision 0018 point 13.8): nothing was sent; the queue waits for it.
    if (result.open) throw result.open
    if (last) await logFailure(ctx, row, result.error)
    else throw new Error(`The purge of ${row.name} did not get through: ${ERROR_WORDS[result.error]}`)
  },
  giveUp: async (ctx, { target }, error) => {
    const [row] = await db(ctx).select().from(purgeTargets).where(eq(purgeTargets.id, target))
    if (row) await recordError(ctx, { source: 'api', scope: `purge: ${row.name}`.slice(0, 200), error }).catch(() => null)
  }
})
