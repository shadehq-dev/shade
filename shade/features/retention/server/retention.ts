import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import { recordAudit } from '../../../kernel/events/index.ts'
import { installedModules } from '../../../kernel/modules/loader.ts'
import { moduleKey } from '../../../kernel/modules/names.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { ValidationIssue } from '../../../kernel/common.ts'
import { INVALID_INPUT, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { purgeAuditLog } from '../../../modules/audit/audit/server/index.ts'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import { advisoryLock } from '../../../kernel/db/index.ts'
import { retentionPeriods } from './retention.sql.ts'
import { UpdateRetentionInput, type RetentionOverview } from '../shared/retention.ts'
import { purgeIdempotencyKeys } from '../../../kernel/protection/protection.ts'
import { purgeEvents } from '../../../kernel/events/kept-data.ts'
import { log } from '../../../kernel/log.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'
import { inTransaction } from '../../../kernel/context.ts'

/*
 * Retention (decision 0017). Every kind of personal data has a period; a job deletes what is older (`purgeExpired`,
 * run hourly by the worker container role). Core registers its own kinds below; modules add theirs with the manifest's
 * `retention` field (registered by the module loader, keys prefixed with the module name). A module's data is
 * cleaned up also while the module is switched off: switching off keeps the data, so its period still applies.
 */

export interface RetentionTarget {
  /** Unique key; module kinds are prefixed with the module name (`appointments.appointments`). */
  key: string
  /** The module whose kind it is (the manifest's `retention`); none for SHADE's own. The admin groups by it. */
  plugin?: string
  /** Admin translation key of the kind's name. */
  label: string
  /** Admin translation key explaining what the period counts from. */
  help?: string
  defaultDays: number
  /** The legal or practical minimum; admins cannot go below it. */
  minDays: number
  /** The period cannot be changed (shown for completeness). */
  fixed?: boolean
  /**
   * Deletes everything older than `before`; returns how many records went. Runs in a transaction of its own. None for a
   * kind that only limits a capability's data (kv's keys, files: `registerCapabilityPurge` purges those). It must only
   * touch the `db` it is given: the preview runs it in a transaction it rolls back, so anything done outside (stored
   * files, outside calls, caches) would really happen.
   */
  purge?: (db: DbOrTx, before: Date, now: Date) => Promise<number>
}

/** The audit target of a change to the periods (`retention_periods`). */
const SETTINGS_TARGET = 'retention'
const DAY_MS = 24 * 60 * 60 * 1000

const targets = new Map<string, RetentionTarget>()

/**
 * A capability's data that a module's declared retention kind limits (review foundation 2): kv's keys, files. The
 * module names the kind in its capability's data (`capabilities.kv.data.retention`); retention purges it with the
 * kind's period, in its own purge and preview, also while the module is off.
 */
export interface CapabilityPurge {
  /** The capability whose `data.retention` names the kind. */
  capability: string
  /** What is purged, for the audit entry: `kv keys`, `private files`. */
  noun: (count: number) => string
  /** Deletes the module's data older than `before`; how many went. */
  purge: (db: DbOrTx, plugin: string, before: Date) => Promise<number>
}

const capabilityPurges = createRegistry<CapabilityPurge>('capability purge')

/** Adds a capability's purge (its feature, at import). */
export function registerCapabilityPurge(purge: CapabilityPurge): void {
  capabilityPurges.register(purge.capability, purge)
}

/** Each installed module's data under the retention kinds its capabilities declare, with the kind's key. */
function capabilityTargets(): { key: string, plugin: string, purge: CapabilityPurge }[] {
  return installedModules().flatMap(plugin => capabilityPurges.values().flatMap((purge) => {
    const entry = (plugin.capabilities as Record<string, { data?: { retention?: string } } | undefined> | undefined)?.[purge.capability]
    const retention = entry?.data?.retention
    return retention ? [{ key: moduleKey(plugin.name, retention), plugin: plugin.name, purge }] : []
  }))
}

/** Adds a kind of data. Throws for a key that is taken, and for a default below the minimum. */
export function registerRetention(target: RetentionTarget): void {
  if (targets.has(target.key)) throw new Error(`Retention for "${target.key}" is already registered`)
  if (target.defaultDays < target.minDays) throw new Error(`Retention for "${target.key}": default below the minimum`)
  targets.set(target.key, target)
}

/** Forgets a kind (the module loader's reset before it loads again). */
export function unregisterRetention(key: string): void {
  targets.delete(key)
}

/** Every registered kind, core first. */
export function retentionTargets(): RetentionTarget[] {
  return [...targets.values()]
}

/** Stored periods, by key; kinds without one use their default. */
async function storedDays(db: DbOrTx): Promise<Record<string, number>> {
  const rows = await db.select({ kind: retentionPeriods.kind, days: retentionPeriods.days }).from(retentionPeriods)
  return Object.fromEntries(rows.map(row => [row.kind, row.days]))
}

function daysOf(target: RetentionTarget, stored: Record<string, number>): number {
  const days = stored[target.key]
  if (target.fixed || typeof days !== 'number') return target.defaultDays
  return Math.max(days, target.minDays)
}

/**
 * The period of one kind in days (its default when none is stored), for a part that shows when its data goes (the trash).
 * No permission check: the period is no secret, and the caller checked its own. Throws for a kind not registered.
 */
export async function retentionDays(ctx: DataContext, key: string): Promise<number> {
  const target = targets.get(key)
  if (!target) throw new Error(`No retention for "${key}"`)
  return daysOf(target, await storedDays(db(ctx)))
}

/** The periods per kind of data. Permission `settings.read`. */
export async function getRetention(ctx: ServiceContext): Promise<RetentionOverview> {
  assertCan(ctx.actor, 'settings.read')
  const stored = await storedDays(db(ctx))
  return {
    kinds: retentionTargets().map(target => ({
      key: target.key,
      ...(target.plugin ? { plugin: target.plugin } : {}),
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
  const issues: ValidationIssue[] = []
  for (const [key, value] of Object.entries(days)) {
    const target = targets.get(key)
    if (!target) issues.push({ path: `days.${key}`, message: 'Unknown kind of data', key: 'retention.errors.unknownKind' })
    else if (target.fixed) issues.push({ path: `days.${key}`, message: 'This period cannot be changed', key: 'retention.errors.fixedPeriod' })
    else if (value < target.minDays) issues.push({ path: `days.${key}`, message: `At least ${target.minDays} days` })
  }
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)

  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Read under the lock: a period changed at the same moment is kept (the concurrency pass).
    const changedIn = (stored: Record<string, number>) => Object.entries(days).filter(([key, value]) => daysOf(targets.get(key)!, stored) !== value)
    await advisoryLock(tx, 'retention-periods')
    const stored = await storedDays(tx)
    const changed = changedIn(stored)
    if (!changed.length) return
    const updatedBy = teamMemberIdOf(ctx)
    for (const [kind, value] of changed) {
      await tx.insert(retentionPeriods).values({ kind, days: value, updatedBy })
        .onConflictDoUpdate({ target: retentionPeriods.kind, set: { days: value, updatedBy, updatedAt: new Date() } })
    }
    await recordAudit(inTx, ctx, {
      action: 'settings.update',
      targetType: SETTINGS_TARGET,
      targetId: SETTINGS_TARGET,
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
  const stored = await storedDays(db(ctx))
  const deleted: Record<string, number> = {}
  for (const target of retentionTargets()) {
    const { purge } = target
    if (!purge) continue
    const days = daysOf(target, stored)
    try {
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        const count = await purge(tx, new Date(now.getTime() - days * DAY_MS), now)
        if (!count) return
        deleted[target.key] = count
        await recordAudit(inTx, ctx, {
          action: 'retention.purge',
          targetType: 'retention',
          targetId: target.key,
          summary: `Deleted ${count} ${count === 1 ? 'record' : 'records'} of ${target.key} older than ${days} ${days === 1 ? 'day' : 'days'}`,
          meta: { count, days }
        })
      })
    } catch (error) {
      log.error(`could not clean up ${target.key}`, { error })
    }
  }
  for (const { key, plugin, purge } of capabilityTargets()) {
    const target = targets.get(key)
    if (!target) continue
    const days = daysOf(target, stored)
    try {
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        const count = await purge.purge(tx, plugin, new Date(now.getTime() - days * DAY_MS))
        if (!count) return
        deleted[key] = (deleted[key] ?? 0) + count
        await recordAudit(inTx, ctx, {
          action: 'retention.purge',
          targetType: 'retention',
          targetId: key,
          summary: `Deleted ${count} ${purge.noun(count)} of the ${plugin} module kept longer than ${key} allows`,
          meta: { count, days, capability: purge.capability }
        })
      })
    } catch (error) {
      log.error(`could not purge the ${purge.capability} of ${plugin}`, { error })
    }
  }
  return deleted
}

/** Thrown to roll a preview back: the purge ran, its count is known, nothing is deleted. */
const PREVIEW = Symbol('retention preview')

/**
 * What the next clean-up would delete, per kind (kinds with nothing to delete are left out). Every kind's purge runs
 * in a transaction that is rolled back, so the counts are exact and nothing in the database changes. Permission
 * `settings.update`, as running the clean-up (review F3): the purges really run, modules' code included, so this is no
 * read; a purge must only touch the `db` it is given.
 */
export async function previewPurge(ctx: ServiceContext, now = new Date()): Promise<Record<string, number>> {
  assertCan(ctx.actor, 'settings.update')
  const stored = await storedDays(db(ctx))
  const due: Record<string, number> = {}
  for (const target of retentionTargets()) {
    const { purge } = target
    if (!purge) continue
    try {
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        const count = await purge(tx, new Date(now.getTime() - daysOf(target, stored) * DAY_MS), now)
        if (count) due[target.key] = count
        throw PREVIEW
      })
    } catch (error) {
      if (error !== PREVIEW) log.error(`could not count ${target.key}`, { error })
    }
  }
  for (const { key, plugin, purge } of capabilityTargets()) {
    const target = targets.get(key)
    if (!target) continue
    try {
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        const count = await purge.purge(tx, plugin, new Date(now.getTime() - daysOf(target, stored) * DAY_MS))
        if (count) due[key] = (due[key] ?? 0) + count
        throw PREVIEW
      })
    } catch (error) {
      if (error !== PREVIEW) log.error(`could not count the ${purge.capability} of ${plugin}`, { error })
    }
  }
  return due
}

/** The job that applies retention: started with the modules' schedules, on the worker container role only. */
export const RETENTION_SCHEDULE = {
  name: 'retention.purge',
  intervalMs: 60 * 60 * 1000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await purgeExpired(ctx)
  }
}

// ─── kinds kept here ────────────────────────────────────────────────────────────────────────────────────────────
// Every part registers what it keeps (its `server/kept-data.ts`, cleanup step 5). Kept here: the audit log (audit is
// below retention) and the kernel's own: its request protection and its event bus.

registerRetention({
  key: 'audit-log',
  label: 'retention.kinds.auditLog',
  defaultDays: 730,
  minDays: 180,
  purge: own((db, before) => purgeAuditLog({ db }, before))
})

// Stored checkout answers (request protection's idempotency keys): only useful for minutes, kept for a day. Rate-limit
// counters are not records: they live in Redis and expire with their window (decision 0007).
registerRetention({
  key: 'request-protection',
  label: 'retention.kinds.requestProtection',
  help: 'retention.kinds.requestProtectionHelp',
  defaultDays: 1,
  minDays: 1,
  fixed: true,
  purge: own(purgeIdempotencyKeys)
})

// The kernel's event bus (decision 0014): an event, for 7 days by default, never while one of its deliveries still
// waits or runs. Its purge is the kernel's function over its own table.
registerRetention({
  key: 'events',
  label: 'retention.kinds.events',
  help: 'retention.kinds.eventsHelp',
  defaultDays: 7,
  minDays: 1,
  purge: own(purgeEvents)
})

// The worker runs it with core's other schedules (`coreSchedules`).
registerCoreSchedule(RETENTION_SCHEDULE)
