import { and, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import { listCollections } from '../../entries/shared'
import { column, resolveModel } from '../../entries/server/model'
import type { ServiceContext } from '../../../platform/context'
import { tables, type DbOrTx } from '../../../platform/db'
import { parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { recordAudit } from '../../audit/server/audit'
import { localParts } from '../../scheduling/server/time'
import { readSiteSettings } from '../../settings/server/settings'
import { readServiceSettings, writeServiceSettings } from '../../services/server/settings'
import { UpdateRetentionInput, type RetentionOverview } from '../shared/retention'

/*
 * Retention (decision 0026). Every kind of personal data has a period; a job deletes what is older (`purgeExpired`,
 * run hourly by the API's admin role). Core registers its own kinds below; plugins add theirs with the manifest's
 * `retention` field (registered by the plugin loader, keys prefixed with the plugin name). A plugin's data is
 * cleaned up also while the plugin is switched off: switching off keeps the data, so its period still applies.
 */

export interface RetentionTarget {
  /** Unique key; plugin kinds are prefixed with the plugin name (`appointments.appointments`). */
  key: string
  /** Admin translation key of the kind's name. */
  label: string
  /** Admin translation key explaining what the period counts from. */
  help?: string
  defaultDays: number
  /** The legal or practical minimum; admins cannot go below it. */
  minDays: number
  /** The period cannot be changed (shown for completeness). */
  fixed?: boolean
  /** Deletes everything older than `before`; returns how many records went. Runs in a transaction of its own. */
  purge: (db: DbOrTx, before: Date, now: Date) => Promise<number>
}

const SERVICE = 'retention'
const DAY_MS = 24 * 60 * 60 * 1000

const targets = new Map<string, RetentionTarget>()

/**
 * Adds a kind of data. Registering a key again replaces it (the plugin loader may run more than once, e.g. in
 * tests). Throws on a default below the minimum.
 */
export function registerRetention(target: RetentionTarget): void {
  if (target.defaultDays < target.minDays) throw new Error(`Retention for "${target.key}": default below the minimum`)
  targets.set(target.key, target)
}

/** Every registered kind, core first. */
export function retentionTargets(): RetentionTarget[] {
  return [...targets.values()]
}

/** Stored periods, by key; kinds without one use their default. */
async function storedDays(db: DbOrTx): Promise<Record<string, number>> {
  const days = (await readServiceSettings(db, SERVICE)).settings.days
  return days && typeof days === 'object' ? days as Record<string, number> : {}
}

function daysOf(target: RetentionTarget, stored: Record<string, number>): number {
  const days = stored[target.key]
  if (target.fixed || typeof days !== 'number') return target.defaultDays
  return Math.max(days, target.minDays)
}

/** The periods per kind of data. Permission `settings.read`. */
export async function getRetention(ctx: ServiceContext): Promise<RetentionOverview> {
  assertCan(ctx.actor, 'settings.read')
  const stored = await storedDays(ctx.db)
  return {
    kinds: retentionTargets().map(target => ({
      key: target.key,
      label: target.label,
      ...(target.help ? { help: target.help } : {}),
      days: daysOf(target, stored),
      defaultDays: target.defaultDays,
      minDays: target.minDays,
      fixed: target.fixed ?? false
    }))
  }
}

/**
 * Changes periods. Permission `settings.update`. VALIDATION for unknown or fixed kinds and for periods below a
 * kind's minimum. Audited as `settings.update` on the `retention` service, with the old and new periods.
 */
export async function updateRetention(ctx: ServiceContext, input: UpdateRetentionInput): Promise<RetentionOverview> {
  assertCan(ctx.actor, 'settings.update')
  const { days } = parseInput(UpdateRetentionInput, input)
  const issues: { path: string, message: string }[] = []
  for (const [key, value] of Object.entries(days)) {
    const target = targets.get(key)
    if (!target) issues.push({ path: `days.${key}`, message: 'Unknown kind of data' })
    else if (target.fixed) issues.push({ path: `days.${key}`, message: 'This period cannot be changed' })
    else if (value < target.minDays) issues.push({ path: `days.${key}`, message: `At least ${target.minDays} days` })
  }
  if (issues.length) throw validation('Invalid input', issues)

  await ctx.db.transaction(async (tx) => {
    const stored = await storedDays(tx)
    const changed = Object.entries(days).filter(([key, value]) => daysOf(targets.get(key)!, stored) !== value)
    if (!changed.length) return
    await writeServiceSettings(tx, ctx, SERVICE, { days: { ...stored, ...days } }, {})
    await recordAudit(tx, ctx, {
      action: 'settings.update',
      targetType: 'service',
      targetId: SERVICE,
      summary: 'Changed how long data is kept',
      meta: { changed: Object.fromEntries(changed.map(([key, value]) => [key, { from: daysOf(targets.get(key)!, stored), to: value }])) }
    })
  })
  return getRetention(ctx)
}

/**
 * Deletes every record older than its kind's period. Run by the retention job as the system; needs
 * `settings.update`. Each kind runs in its own transaction, and a kind that fails is reported and skipped while
 * the others still run. One audit entry per kind that lost records (`retention.purge`, with the count, never the
 * records themselves).
 */
export async function purgeExpired(ctx: ServiceContext, now = new Date()): Promise<Record<string, number>> {
  assertCan(ctx.actor, 'settings.update')
  const stored = await storedDays(ctx.db)
  const deleted: Record<string, number> = {}
  for (const target of retentionTargets()) {
    const days = daysOf(target, stored)
    try {
      await ctx.db.transaction(async (tx) => {
        const count = await target.purge(tx, new Date(now.getTime() - days * DAY_MS), now)
        if (!count) return
        deleted[target.key] = count
        await recordAudit(tx, ctx, {
          action: 'retention.purge',
          targetType: 'retention',
          targetId: target.key,
          summary: `Deleted ${count} ${count === 1 ? 'record' : 'records'} of ${target.key} older than ${days} ${days === 1 ? 'day' : 'days'}`,
          meta: { count, days }
        })
      })
    } catch (error) {
      console.error(`[retention] could not clean up ${target.key}`, error)
    }
  }
  return deleted
}

/** Thrown to roll a preview back: the purge ran, its count is known, nothing is deleted. */
const PREVIEW = Symbol('retention preview')

/**
 * What the next clean-up would delete, per kind (kinds with nothing to delete are left out). Every kind's purge runs
 * in a transaction that is rolled back, so the counts are exact and nothing changes. Permission `settings.read`.
 */
export async function previewPurge(ctx: ServiceContext, now = new Date()): Promise<Record<string, number>> {
  assertCan(ctx.actor, 'settings.read')
  const stored = await storedDays(ctx.db)
  const due: Record<string, number> = {}
  for (const target of retentionTargets()) {
    try {
      await ctx.db.transaction(async (tx) => {
        const count = await target.purge(tx, new Date(now.getTime() - daysOf(target, stored) * DAY_MS), now)
        if (count) due[target.key] = count
        throw PREVIEW
      })
    } catch (error) {
      if (error !== PREVIEW) console.error(`[retention] could not count ${target.key}`, error)
    }
  }
  return due
}

/** The job that applies retention: started with the plugin jobs, on the API's admin role only. */
export const RETENTION_JOB = {
  name: 'retention.purge',
  intervalMs: 60 * 60 * 1000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await purgeExpired(ctx)
  }
}

// ─── core kinds ─────────────────────────────────────────────────────────────────────────────────────────────────

registerRetention({
  key: 'email-log',
  label: 'retention.kinds.emailLog',
  defaultDays: 90,
  minDays: 7,
  purge: async (db, before) => (await db.delete(tables.emailLog).where(lt(tables.emailLog.createdAt, before)).returning({ id: tables.emailLog.id })).length
})

registerRetention({
  key: 'form-submissions',
  label: 'retention.kinds.formSubmissions',
  defaultDays: 365,
  minDays: 30,
  purge: async (db, before) => (await db.delete(tables.formSubmissions).where(lt(tables.formSubmissions.createdAt, before)).returning({ id: tables.formSubmissions.id })).length
})

registerRetention({
  key: 'audit-log',
  label: 'retention.kinds.auditLog',
  defaultDays: 730,
  minDays: 180,
  purge: async (db, before) => (await db.delete(tables.auditLog).where(lt(tables.auditLog.createdAt, before)).returning({ id: tables.auditLog.id })).length
})

// Analytics recognise a visitor for one day only (decision 0012). Earlier days' hashes go also on days without
// hits; `recordHit` only cleans up when a hit comes in.
registerRetention({
  key: 'analytics-visitors',
  label: 'retention.kinds.analyticsVisitors',
  help: 'retention.kinds.analyticsVisitorsHelp',
  defaultDays: 1,
  minDays: 1,
  fixed: true,
  purge: async (db, _before, now) => {
    const today = localParts(now, (await readSiteSettings(db)).timeZone).date
    return (await db.delete(tables.analyticsSeen).where(lt(tables.analyticsSeen.day, today)).returning({ day: tables.analyticsSeen.day })).length
  }
})

// An expired API token no longer works; it stays listed (marked expired) for a while, then goes.
registerRetention({
  key: 'expired-tokens',
  label: 'retention.kinds.expiredTokens',
  help: 'retention.kinds.expiredTokensHelp',
  defaultDays: 90,
  minDays: 1,
  purge: async (db, before) => (await db.delete(tables.apiTokens)
    .where(and(isNotNull(tables.apiTokens.expiresAt), lt(tables.apiTokens.expiresAt, before)))
    .returning({ id: tables.apiTokens.id })).length
})

// Old versions of pages and entries (decision 19): a busy page keeps every autosave otherwise. Never the latest or the
// published version of an entry, whatever their age; a version's own tables (repeaters, languages) go with it.
registerRetention({
  key: 'versions',
  label: 'retention.kinds.versions',
  help: 'retention.kinds.versionsHelp',
  defaultDays: 730,
  minDays: 30,
  purge: async (db, before) => {
    let deleted = 0
    for (const collection of listCollections()) {
      const model = resolveModel(collection.slug)
      if (!model.versions) continue
      const versions = model.versions.table
      const main = model.main.table
      const id = column(versions, 'id')
      const latest = column(main, 'latest_version_id')
      const published = column(main, 'published_version_id')
      const kept = sql`select ${latest} from ${main} where ${latest} is not null union select ${published} from ${main} where ${published} is not null`
      deleted += (await db.delete(versions).where(and(lt(column(versions, 'version_created_at'), before), sql`${id} not in (${kept})`)).returning({ id })).length
    }
    return deleted
  }
})

// Page views and referrers per day (decision 24): counts, no visitors, but they grow by a row per page per day.
registerRetention({
  key: 'analytics',
  label: 'retention.kinds.analytics',
  help: 'retention.kinds.analyticsHelp',
  defaultDays: 730,
  minDays: 90,
  purge: async (db, before) => {
    const day = localParts(before, (await readSiteSettings(db)).timeZone).date
    const daily = await db.delete(tables.analyticsDaily).where(lt(tables.analyticsDaily.day, day)).returning({ day: tables.analyticsDaily.day })
    const referrers = await db.delete(tables.analyticsReferrers).where(lt(tables.analyticsReferrers.day, day)).returning({ day: tables.analyticsReferrers.day })
    return daily.length + referrers.length
  }
})

// The backup made when a plugin is uninstalled (decision 26): long enough to change your mind, then it goes.
registerRetention({
  key: 'plugin-backups',
  label: 'retention.kinds.pluginBackups',
  help: 'retention.kinds.pluginBackupsHelp',
  defaultDays: 90,
  minDays: 7,
  purge: async (db, before) => (await db.delete(tables.pluginBackups).where(lt(tables.pluginBackups.createdAt, before)).returning({ id: tables.pluginBackups.id })).length
})

// Payments are bookkeeping records once paid: Dutch law keeps them seven years (like the shop's orders). A payment
// that was never paid is no record of anything and goes much sooner (decision 27).
registerRetention({
  key: 'payments',
  label: 'retention.kinds.payments',
  help: 'retention.kinds.paymentsHelp',
  defaultDays: 2557,
  minDays: 2557,
  purge: async (db, before) => (await db.delete(tables.payments).where(and(isNotNull(tables.payments.paidAt), lt(tables.payments.createdAt, before))).returning({ id: tables.payments.id })).length
})

registerRetention({
  key: 'unpaid-payments',
  label: 'retention.kinds.unpaidPayments',
  help: 'retention.kinds.unpaidPaymentsHelp',
  defaultDays: 90,
  minDays: 30,
  purge: async (db, before) => (await db.delete(tables.payments).where(and(isNull(tables.payments.paidAt), lt(tables.payments.createdAt, before))).returning({ id: tables.payments.id })).length
})

// Sessions and sign-in codes (editors' and visitors', decision 0016): Better Auth refuses expired ones but never
// deletes them, and they hold an IP address and a browser.
registerRetention({
  key: 'expired-sessions',
  label: 'retention.kinds.expiredSessions',
  help: 'retention.kinds.expiredSessionsHelp',
  defaultDays: 1,
  minDays: 1,
  purge: async (db, before) => {
    let deleted = 0
    for (const table of [tables.authSessions, tables.visitorSessions, tables.authVerifications, tables.visitorVerifications]) {
      deleted += (await db.delete(table).where(lt(table.expiresAt, before)).returning({ id: table.id })).length
    }
    return deleted
  }
})

// Request counters and stored checkout answers (request protection): only useful for minutes, kept for a day.
registerRetention({
  key: 'request-protection',
  label: 'retention.kinds.requestProtection',
  help: 'retention.kinds.requestProtectionHelp',
  defaultDays: 1,
  minDays: 1,
  fixed: true,
  purge: async (db, before) => {
    const windows = await db.delete(tables.rateLimits).where(lt(tables.rateLimits.windowStart, before)).returning({ key: tables.rateLimits.key })
    const keys = await db.delete(tables.idempotencyKeys).where(lt(tables.idempotencyKeys.createdAt, before)).returning({ key: tables.idempotencyKeys.key })
    return windows.length + keys.length
  }
})
