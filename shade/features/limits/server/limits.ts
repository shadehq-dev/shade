import { and, eq, like, lt, sql } from 'drizzle-orm'
import { TeamRole } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../kernel/db/index.ts'
import { conflict } from '../../../kernel/errors.ts'
import type { Counters } from '../../../kernel/ports.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { createRegistry } from '../../../kernel/registry.ts'
import { setRoomCheck } from '../../../kernel/queue/module-jobs.ts'
import { LIMIT_NAMES, LIMITS_IN_MB, type LimitName, type LimitUsage, type UsageOverview } from '../shared/limits.ts'
import { limitUsage } from './limit-usage.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Usage limits per instance (decision 0004 point 15). The operator sets them in the server's environment; apps/api reads them
 * in config.ts and hands them over at start (`setLimits`). Nothing here reads them from the database, and no route
 * writes them. Empty means no limit.
 *
 * Counting (point 6): the parts that own what is counted register a count (`registerUsageCount`). Storage, team members
 * and accounts are counted exactly, in the write's transaction under one advisory lock per limit; the database size,
 * entries, emails today and queued jobs come from the worker's snapshot every 5 minutes (`takeUsageSnapshot`), which
 * may let a few minutes' worth past. A snapshot older than two rounds (the worker is down, or maintenance holds its
 * schedules), or one taken before the period its count starts (emails today, just after midnight), is not trusted:
 * that limit is counted live instead until the next snapshot. API requests are counted per hour in Redis by every container (`countRequest`),
 * added to Postgres by the same snapshot, and never refused (point 5).
 *
 * At a limit new things are refused with CONFLICT (`limits.errors.<limit>`); nothing is ever deleted (point 4).
 */

/** Counted live, in the write's transaction. */
const EXACT: ReadonlySet<LimitName> = new Set(['storage', 'team-members', 'accounts'])
const MB = 1024 * 1024
/** How long a request counter of one hour lives in Redis: long enough for the next snapshots to read its last count. */
const REQUEST_COUNTER_MS = 3 * 60 * 60_000
/** The worker's snapshot round (`limits.snapshot`, server/schedule.ts). */
export const SNAPSHOT_INTERVAL_MS = 5 * 60_000
/** A snapshot older than two rounds is stale: the limit is counted live instead. */
const SNAPSHOT_STALE_MS = 2 * SNAPSHOT_INTERVAL_MS
/** Hours of API requests kept in Postgres: this month and the last. */
const REQUEST_HOURS_KEPT_MS = 62 * 24 * 60 * 60_000

let maxima: Partial<Record<LimitName, number>> = {}

/** The operator's limits, from the environment (apps/api). Nothing, or no argument, means no limits (tests reset with it). */
export function setLimits(limits: Partial<Record<LimitName, number>> = {}): void {
  maxima = Object.fromEntries(Object.entries(limits).filter(([, value]) => typeof value === 'number' && value > 0))
}

/** A limit's maximum in its unit (bytes for storage and the database), or null for none. */
export function limitMax(limit: LimitName): number | null {
  const value = maxima[limit]
  if (value === undefined) return null
  return LIMITS_IN_MB.has(limit) ? value * MB : value
}

/** What a part counts for a limit: its share, now. Storage is counted by media and by files, the rest by one part each. */
export type UsageCount = (db: DbOrTx, now: Date) => Promise<number>
/** When the period a count covers began (emails today: midnight in the site's time zone); a snapshot from before it is stale. */
type UsagePeriodStart = (db: DbOrTx, now: Date) => Promise<Date>
const COUNTS = createRegistry<{ limit: LimitName, count: UsageCount, periodStart?: UsagePeriodStart }>('usage count', 'refuse')

/**
 * Registers a part's count for a limit, under the part's own name (`media`, `files`). `periodStart`, for a count of a
 * period (emails today), says when the period began.
 */
export function registerUsageCount(limit: LimitName, part: string, count: UsageCount, periodStart?: UsagePeriodStart): void {
  COUNTS.register(`${limit}:${part}`, { limit, count, ...(periodStart ? { periodStart } : {}) })
}

/** Every registered count of a limit, added up (the database size is counted here, from Postgres itself). */
async function countNow(db: DbOrTx, limit: LimitName, now: Date): Promise<number> {
  if (limit === 'database') {
    const [row] = await db.execute<{ size: string }>(sql`select pg_database_size(current_database())::bigint as size`)
    return Number(row?.size ?? 0)
  }
  let total = 0
  for (const entry of COUNTS.values()) if (entry.limit === limit) total += await entry.count(db, now)
  return total
}

/** The hour a request counts in (`2026-11-11T14`, UTC). */
const hourOf = (now: Date) => now.toISOString().slice(0, 13)

/** What the snapshot holds for a limit; API requests: this month's hours added up. */
async function snapshotOf(db: DbOrTx, limit: LimitName, now: Date): Promise<{ used: number, takenAt: Date | null }> {
  if (limit === 'api-requests') {
    const [row] = await db.select({ used: sql<string>`coalesce(sum(${limitUsage.used}), 0)::bigint`, takenAt: sql<Date | null>`max(${limitUsage.takenAt})` })
      .from(limitUsage).where(and(eq(limitUsage.limit, limit), like(limitUsage.period, `${now.toISOString().slice(0, 7)}-%`)))
    return { used: Number(row?.used ?? 0), takenAt: row?.takenAt ? new Date(row.takenAt) : null }
  }
  const [row] = await db.select().from(limitUsage).where(and(eq(limitUsage.limit, limit), eq(limitUsage.period, '')))
  return { used: row?.used ?? 0, takenAt: row?.takenAt ?? null }
}

/**
 * A snapshot limit as used now: the snapshot while it is fresh, else counted live (takenAt null). Fresh means taken in
 * the last two rounds and not before the period its counts start.
 */
async function snapshotOrLive(db: DbOrTx, limit: Exclude<LimitName, 'api-requests'>, now: Date): Promise<{ used: number, takenAt: Date | null }> {
  const snapshot = await snapshotOf(db, limit, now)
  const fresh = snapshot.takenAt && now.getTime() - snapshot.takenAt.getTime() <= SNAPSHOT_STALE_MS && !await beforePeriod(db, limit, snapshot.takenAt, now)
  return fresh ? snapshot : { used: await countNow(db, limit, now), takenAt: null }
}

/** Whether `takenAt` is before the period one of the limit's counts covers (yesterday's emails, read after midnight). */
async function beforePeriod(db: DbOrTx, limit: LimitName, takenAt: Date, now: Date): Promise<boolean> {
  for (const entry of COUNTS.values()) {
    if (entry.limit === limit && entry.periodStart && takenAt < await entry.periodStart(db, now)) return true
  }
  return false
}

/** The refusal at a limit: the code, the key and which limit, never how much is used. */
function full(limit: LimitName) {
  return conflict({ key: `limits.errors.${limit}` }, `This instance has reached its ${limit} limit. Ask whoever runs your server to raise it.`)
}

/**
 * Refuses `adding` more of `limit` when it would pass the maximum (CONFLICT, `limits.errors.<limit>`); does nothing
 * without a maximum. For storage, team members and accounts `db` must be the write's transaction: the count is taken under
 * a lock per limit, so two writes can't both take the last room. The others read the worker's snapshot, or count live
 * while it is stale. API requests are never refused (point 5).
 */
export async function assertRoom(ctx: DataContext, limit: Exclude<LimitName, 'api-requests'>, adding = 1, now = new Date()): Promise<void> {
  const max = limitMax(limit)
  if (max === null) return
  let used: number
  if (EXACT.has(limit)) {
    await advisoryLock(db(ctx), `limits:${limit}`)
    used = await countNow(db(ctx), limit, now)
  } else {
    used = (await snapshotOrLive(db(ctx), limit, now)).used
  }
  if (used + adding > max) throw full(limit)
}

// The kernel asks it before a module's new job (the room check port, `kernel/ports.ts`).
setRoomCheck((db, limit, adding = 1) => assertRoom({ db }, limit, adding))

/** Whether there is room, without refusing: for an email over the day's limit, logged as `limited` and not sent. */
export async function hasRoom(ctx: DataContext, limit: Exclude<LimitName, 'api-requests'>, adding = 1, now = new Date()): Promise<boolean> {
  try {
    await assertRoom(ctx, limit, adding, now)
    return true
  } catch (error) {
    if ((error as { key?: string }).key === `limits.errors.${limit}`) return false
    throw error
  }
}

/** One request to the content API or the account API, counted in Redis for its hour (point 5). Never throws. */
export async function countRequest(counters: Counters | undefined, now = new Date()): Promise<void> {
  if (!counters) return
  await counters.hit(`usage:requests:${hourOf(now)}`, { limit: Number.MAX_SAFE_INTEGER, windowMs: REQUEST_COUNTER_MS }).catch(() => {})
}

/**
 * The worker's snapshot, every 5 minutes (point 6): the database size, entries, emails today and queued jobs, and the
 * API requests of this hour and the last from Redis (each hour's whole count, so taking it again never counts twice).
 */
export async function takeUsageSnapshot(ctx: DataContext, counters: Counters | undefined, now = new Date()): Promise<void> {
  for (const limit of ['database', 'entries', 'emails-per-day', 'queued-jobs'] as const) {
    const used = await countNow(db(ctx), limit, now)
    await db(ctx).insert(limitUsage).values({ limit, period: '', used, takenAt: now })
      .onConflictDoUpdate({ target: [limitUsage.limit, limitUsage.period], set: { used, takenAt: now } })
  }
  if (counters) {
    for (const hour of [hourOf(new Date(now.getTime() - 60 * 60_000)), hourOf(now)]) {
      const used = await counters.peek(`usage:requests:${hour}`).catch(() => 0)
      if (!used) continue
      // The hour's count only grows while its counter lives: the larger of the two is the hour's.
      await db(ctx).insert(limitUsage).values({ limit: 'api-requests', period: hour, used, takenAt: now })
        .onConflictDoUpdate({ target: [limitUsage.limit, limitUsage.period], set: { used: sql`greatest(${limitUsage.used}, ${used})`, takenAt: now } })
    }
  }
  await db(ctx).delete(limitUsage).where(and(eq(limitUsage.limit, 'api-requests'), like(limitUsage.period, '____-__-__T__'), lt(limitUsage.takenAt, new Date(now.getTime() - REQUEST_HOURS_KEPT_MS))))
}

const levelOf = (used: number, max: number | null): 0 | 80 | 100 => (max === null ? 0 : used >= max ? 100 : used >= max * 0.8 ? 80 : 0)

/** Every limit as used now: storage, team members and accounts counted live, the others from the snapshot (live while it is stale). */
async function usageOf(db: DbOrTx, now: Date): Promise<LimitUsage[]> {
  const usage: LimitUsage[] = []
  for (const limit of LIMIT_NAMES) {
    const max = limitMax(limit)
    const { used, takenAt } = EXACT.has(limit)
      ? { used: await countNow(db, limit, now), takenAt: null }
      : limit === 'api-requests' ? await snapshotOf(db, limit, now) : await snapshotOrLive(db, limit, now)
    usage.push({ limit, used, max, level: levelOf(used, max), takenAt: takenAt?.toISOString() ?? null })
  }
  return usage
}

/** The Usage card (point 9): every limit, used and its maximum. Permission: `settings.read`. */
export async function getUsage(ctx: ServiceContext, now = new Date()): Promise<UsageOverview> {
  assertCan(ctx.actor, 'settings.read')
  const limits = await usageOf(db(ctx), now)
  const taken = limits.map(limit => limit.takenAt).filter((at): at is string => !!at).sort().at(-1) ?? null
  return { limits, takenAt: taken }
}

/** For the operator's metrics (point 8): used and maximum per limit, the maximum omitted where there is none. */
export async function usageForMetrics(ctx: DataContext, now = new Date()): Promise<LimitUsage[]> {
  return usageOf(db(ctx), now)
}

/** The levels a limit was alerted at on `day`, from its `alerted` mark (`2026-11-11:80,100`). */
function alertedOn(alerted: string | null | undefined, day: string): number[] {
  if (!alerted?.startsWith(`${day}:`)) return []
  return alerted.slice(day.length + 1).split(',').map(Number)
}

/**
 * The limits that reached 80% or 100% and were not alerted at that level, or a higher one, today (point 7), marked as
 * alerted. For the `limits` alert rule: each level raises once a day, however often the use moves between 80% and
 * 100% (and 80% after 100% on the same day raises nothing).
 */
export async function limitsToAlert(ctx: DataContext, now = new Date()): Promise<{ limit: LimitName, level: 80 | 100 }[]> {
  const day = now.toISOString().slice(0, 10)
  const found: { limit: LimitName, level: 80 | 100 }[] = []
  for (const usage of await usageOf(db(ctx), now)) {
    if (usage.level === 0) continue
    const [row] = await db(ctx).select({ alerted: limitUsage.alerted }).from(limitUsage).where(and(eq(limitUsage.limit, usage.limit), eq(limitUsage.period, 'alert')))
    const levels = alertedOn(row?.alerted, day)
    if (levels.some(level => level >= usage.level)) continue
    const key = `${day}:${[...levels, usage.level].join(',')}`
    await db(ctx).insert(limitUsage).values({ limit: usage.limit, period: 'alert', used: usage.used, takenAt: now, alerted: key })
      .onConflictDoUpdate({ target: [limitUsage.limit, limitUsage.period], set: { used: usage.used, takenAt: now, alerted: key } })
    found.push({ limit: usage.limit, level: usage.level })
  }
  return found
}

/**
 * The database limit for what the team creates (decision 0004 point 15.4): refused for a team member (or their token), never
 * for a visitor's write, a module acting for one, or the system, so a full database never loses a customer's order.
 */
export async function assertTeamRoom(ctx: DataContext, actor: { role: string } | null | undefined, now = new Date()): Promise<void> {
  // The team's roles (`TeamRole`): what they create is refused at the database limit; visitors', modules' and the system's goes on.
  if (actor && TeamRole.safeParse(actor.role).success) await assertRoom(ctx, 'database', 1, now)
}
