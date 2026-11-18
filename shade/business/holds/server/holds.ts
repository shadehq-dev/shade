import { createHash } from 'node:crypto'
import { and, asc, eq, getTableName, gt, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import { afterCommit, inTransaction, pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../kernel/db/index.ts'
import { conflict } from '../../../kernel/errors.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import { log } from '../../../kernel/log.ts'
import { REALTIME_TOPIC } from '../../../kernel/plugins/define.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { registerCoreSchedule } from '../../../kernel/schedules/registry.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { realtimeChannel } from '../../../features/realtime/server/index.ts'
import { holds } from './holds.sql.ts'

/*
 * Holds (decision 0055 point 7.5): a plugin holds N of one of its resources until an expiry, or a time range of it,
 * then confirms or releases the hold. Holds keep no catalogue: the plugin names the resource and gives its capacity
 * with each hold, from its own data. Each hold is taken under a lock per resource, after counting what is held, so the
 * last place is never held twice; a quota per holder limits how many a holder holds at once. Expired holds stop
 * counting at their expiry; a sweep marks them, and pages that show a resource's count hear of every change.
 */

type HoldRow = typeof holds.$inferSelect

/** A resource's name: 1 to 200 characters, no control characters. */
const RESOURCE = /^[^\p{Cc}]{1,200}$/u
/** A holder's or a group's key: 1 to 200 characters, no control characters. */
const KEY = RESOURCE

export type HoldStatus = HoldRow['status']

export interface Hold {
  id: string
  resource: string
  quantity: number
  /** A time range's start and end, or null for a count. */
  start: string | null
  end: string | null
  holders: string[]
  group: string | null
  status: HoldStatus
  /** When a `held` hold stops counting. */
  expiresAt: string | null
  createdAt: string
}

export interface TimeRange {
  start: Date
  /** Not included: a range ending at 10:00 and one starting at 10:00 don't overlap. */
  end: Date
}

export interface HoldInput {
  /** The plugin's name for what is held: `sku:ABC-1`, `calendar:default`. */
  resource: string
  /** How many (default 1). */
  quantity?: number
  /** How many the resource has, from the plugin's own data; left out, no limit (a quota alone). */
  capacity?: number
  /** A time range of the resource; left out, a count. */
  during?: TimeRange
  /** Minutes kept free before and after a time range: holds closer than that overlap. */
  bufferMinutes?: number
  /** When the hold stops counting unless it is confirmed. */
  expiresAt: Date
  /** Who holds it, as the plugin's keys (`contact:<id>`, `ip:<visitor key>`), for `quota`. */
  holders?: string[]
  /** At most this many running holds of this resource per holder: one more is refused. */
  quota?: number
  /** The plugin's name for holds that go together (an order's): read and released as one. */
  group?: string
}

export interface CountOptions {
  /** Count only holds overlapping this time range; left out, every hold of the resource. */
  during?: TimeRange
  bufferMinutes?: number
  /** The moment counted at (default now): `held` holds expired by then don't count. */
  at?: Date
}

const toHold = (row: HoldRow): Hold => ({
  id: row.id,
  resource: row.resource,
  quantity: row.quantity,
  start: toIsoOrNull(row.startsAt),
  end: toIsoOrNull(row.endsAt),
  holders: row.holders,
  group: row.group,
  status: row.status,
  expiresAt: toIsoOrNull(row.expiresAt),
  createdAt: toIso(row.createdAt)
})

/** The plugin SHADE made `ctx` for: holds are always a plugin's own. */
function ownerOf(ctx: ServiceContext, what: string): string {
  const owner = pluginOfContext(ctx)
  if (!owner) throw new Error(`${what} needs the context SHADE gave the plugin’s code: not one made up`)
  return owner
}

function assertKey(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !KEY.test(value)) throw new Error(`${what} is 1 to 200 characters: "${String(value)}" is not`)
}

function assertCount(value: unknown, what: string, min: number): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < min) throw new Error(`${what} is a whole number of at least ${min}`)
}

function assertRange(range: TimeRange | undefined): void {
  if (range === undefined) return
  if (!(range.start instanceof Date) || !(range.end instanceof Date) || Number.isNaN(range.start.getTime()) || Number.isNaN(range.end.getTime())) throw new Error('A time range is two moments')
  if (range.start >= range.end) throw new Error('A time range ends after it starts')
}

/**
 * The realtime topic SHADE tells when a resource's holds change (`sendRealtimeUpdate`'s topics, decision 0010 point
 * 24): `holds:<resource>`, or for a name a topic can't hold, `holds:~` and a hash of it. A route that shows a
 * resource's count names this topic in its `realtime`.
 */
export function holdsTopic(resource: string): string {
  const plain = `holds:${resource}`
  return REALTIME_TOPIC.test(plain) ? plain : `holds:~${createHash('sha256').update(resource).digest('hex').slice(0, 32)}`
}

/** Tells the pages that show `resource`'s count that it changed, once the change commits. */
async function changed(ctx: ServiceContext, owner: string, resources: Iterable<string>): Promise<void> {
  for (const resource of new Set(resources)) {
    await afterCommit(ctx, () => announce(ctx, realtimeChannel(owner, holdsTopic(resource)), 'changed'))
  }
}

/** Holds that count at `at`: confirmed ones, and held ones not yet expired. */
const counting = (at: Date): SQL => or(eq(holds.status, 'confirmed'), and(eq(holds.status, 'held'), gt(holds.expiresAt, at)))!

/** The overlap of a hold's range with `range`, widened by the buffer on both sides. */
const overlapping = (range: TimeRange, bufferMinutes: number): SQL => {
  const buffer = bufferMinutes * 60_000
  return sql`${holds.during} && tstzrange(${new Date(range.start.getTime() - buffer).toISOString()}::timestamptz, ${new Date(range.end.getTime() + buffer).toISOString()}::timestamptz, '[)')`
}

async function countHeld(db: DbOrTx, owner: string, resource: string, options: CountOptions): Promise<number> {
  const [row] = await db.select({ held: sql<number>`coalesce(sum(${holds.quantity}), 0)::int` }).from(holds).where(and(
    eq(holds.owner, owner),
    eq(holds.resource, resource),
    counting(options.at ?? new Date()),
    options.during ? overlapping(options.during, options.bufferMinutes ?? 0) : undefined
  ))
  return row?.held ?? 0
}

/**
 * How many of the plugin's `resource` are held now (or `at`): confirmed holds and held ones not expired, overlapping
 * `during` (widened by `bufferMinutes`) when given. The plugin's free count is its capacity minus this.
 */
export async function heldCount(ctx: ServiceContext, resource: string, options: CountOptions = {}): Promise<number> {
  const owner = ownerOf(ctx, 'heldCount')
  assertKey(resource, 'A resource')
  assertRange(options.during)
  return countHeld(ctx.db, owner, resource, options)
}

/**
 * `heldCount` for many of the plugin's resources at once (a stock list): each resource with how many are held, 0 for
 * none. No time ranges: for counts.
 */
export async function heldCounts(ctx: ServiceContext, resources: readonly string[], options: { at?: Date } = {}): Promise<Map<string, number>> {
  const owner = ownerOf(ctx, 'heldCounts')
  for (const resource of resources) assertKey(resource, 'A resource')
  const counts = new Map(resources.map(resource => [resource, 0]))
  if (!resources.length) return counts
  const rows = await ctx.db.select({ resource: holds.resource, held: sql<number>`sum(${holds.quantity})::int` }).from(holds)
    .where(and(eq(holds.owner, owner), inArray(holds.resource, [...new Set(resources)]), counting(options.at ?? new Date())))
    .groupBy(holds.resource)
  for (const row of rows) counts.set(row.resource, row.held)
  return counts
}

/**
 * Holds `quantity` of the plugin's `resource` until `expiresAt`, in `ctx`'s transaction when it is on one. Under a lock
 * per holder and per resource (in that order, so callers never deadlock): with `quota`, refused when a holder already
 * has that many running holds of the resource (CONFLICT `holds.errors.quota`); with `capacity`, refused when fewer than
 * `quantity` are free, counted over `during` with its buffer for a time range (CONFLICT `holds.errors.full`, with
 * `available`). Programming errors (a bad name, an expiry in the past) throw plain errors.
 */
export async function hold(ctx: ServiceContext, input: HoldInput, now = new Date()): Promise<Hold> {
  const owner = ownerOf(ctx, 'hold')
  const quantity = input.quantity ?? 1
  const holders = [...new Set(input.holders ?? [])].sort()
  assertKey(input.resource, 'A resource')
  assertCount(quantity, 'A quantity', 1)
  if (input.capacity !== undefined) assertCount(input.capacity, 'A capacity', 0)
  if (input.quota !== undefined) assertCount(input.quota, 'A quota', 1)
  if (input.quota !== undefined && !holders.length) throw new Error('A quota needs the holders it counts')
  if (input.bufferMinutes !== undefined) assertCount(input.bufferMinutes, 'A buffer', 0)
  if (input.bufferMinutes !== undefined && !input.during) throw new Error('A buffer is for a time range')
  for (const holder of holders) assertKey(holder, 'A holder')
  if (input.group !== undefined) assertKey(input.group, 'A group')
  assertRange(input.during)
  if (!(input.expiresAt instanceof Date) || !(input.expiresAt > now)) throw new Error('A hold expires after now')

  return inTransaction(ctx, async (inTx) => {
    for (const holder of holders) await advisoryLock(inTx.db, `holds:holder:${owner}:${holder}`)
    await advisoryLock(inTx.db, `holds:resource:${owner}:${input.resource}`)
    if (input.quota !== undefined) {
      for (const holder of holders) {
        const [row] = await inTx.db.select({ running: sql<number>`count(*)::int` }).from(holds).where(and(
          eq(holds.owner, owner),
          eq(holds.resource, input.resource),
          counting(now),
          sql`${holds.holders} @> array[${holder}]::text[]`
        ))
        if ((row?.running ?? 0) >= input.quota) {
          throw conflict({ key: 'holds.errors.quota', params: { max: input.quota } }, `At most ${input.quota} held at once`)
        }
      }
    }
    if (input.capacity !== undefined) {
      const available = Math.max(input.capacity - await countHeld(inTx.db, owner, input.resource, { during: input.during, bufferMinutes: input.bufferMinutes, at: now }), 0)
      if (available < quantity) {
        throw conflict({ key: 'holds.errors.full', params: { available } }, available ? `Only ${available} left` : 'None left')
      }
    }
    const [row] = await inTx.db.insert(holds).values({
      owner,
      resource: input.resource,
      quantity,
      startsAt: input.during?.start ?? null,
      endsAt: input.during?.end ?? null,
      holders,
      group: input.group ?? null,
      expiresAt: input.expiresAt
    }).returning()
    await changed(inTx, owner, [input.resource])
    return toHold(row!)
  })
}

/** One of the plugin's own holds, or none for an id that is not a uuid or not its own. */
const ownHold = (owner: string, id: string): SQL => and(eq(holds.owner, owner), eq(holds.id, /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : '00000000-0000-0000-0000-000000000000'))!

/**
 * Confirms one of the plugin's holds: a `held` one before its expiry, or, with `taken`, a confirmed one. A confirmed
 * hold counts until it is released; with `taken` the plugin took what it held out of its own count in this
 * transaction (stock sold), so the hold is kept as proof and counts no more. Null when it can't be confirmed: expired,
 * released, taken already, unknown or another plugin's.
 */
export async function confirmHold(ctx: ServiceContext, id: string, options: { taken?: boolean } = {}, now = new Date()): Promise<Hold | null> {
  const owner = ownerOf(ctx, 'confirmHold')
  const from = or(and(eq(holds.status, 'held'), gt(holds.expiresAt, now)), options.taken ? eq(holds.status, 'confirmed') : undefined)
  const [row] = await ctx.db.update(holds).set({
    status: options.taken ? 'taken' : 'confirmed',
    expiresAt: null,
    confirmedAt: sql`coalesce(${holds.confirmedAt}, ${now.toISOString()}::timestamptz)`,
    ...(options.taken ? { holders: [], endedAt: now } : {})
  }).where(and(ownHold(owner, id), from)).returning()
  if (!row) return null
  await changed(ctx, owner, [row.resource])
  return toHold(row)
}

/** Ends running holds matching `where`: they count no more and keep nobody's key. */
async function release(ctx: ServiceContext, owner: string, where: SQL, now: Date): Promise<Hold[]> {
  const rows = await ctx.db.update(holds).set({ status: 'released', expiresAt: null, holders: [], endedAt: now })
    .where(and(eq(holds.owner, owner), inArray(holds.status, ['held', 'confirmed']), where)).returning()
  await changed(ctx, owner, rows.map(row => row.resource))
  return rows.map(toHold)
}

/** Releases one of the plugin's held or confirmed holds. Null when there was none to release (ended, unknown, another plugin's). */
export async function releaseHold(ctx: ServiceContext, id: string, now = new Date()): Promise<Hold | null> {
  const owner = ownerOf(ctx, 'releaseHold')
  return (await release(ctx, owner, ownHold(owner, id), now))[0] ?? null
}

/** Releases every held or confirmed hold of the plugin's `group`; the ones it released. */
export async function releaseGroup(ctx: ServiceContext, group: string, now = new Date()): Promise<Hold[]> {
  const owner = ownerOf(ctx, 'releaseGroup')
  assertKey(group, 'A group')
  return release(ctx, owner, eq(holds.group, group), now)
}

/** The plugin's holds of `group`, in any status, by resource. */
export async function groupHolds(ctx: ServiceContext, group: string): Promise<Hold[]> {
  const owner = ownerOf(ctx, 'groupHolds')
  assertKey(group, 'A group')
  const rows = await ctx.db.select().from(holds).where(and(eq(holds.owner, owner), eq(holds.group, group))).orderBy(asc(holds.resource), asc(holds.createdAt))
  return rows.map(toHold)
}

/** How many expired holds one sweep marks at most; the rest wait for the next run (every minute). */
const SWEEP_LIMIT = 500
/** How long an ended hold is kept before the sweep deletes it: taken holds stay, as proof. */
const ENDED_KEPT_MS = 7 * 24 * 60 * 60_000

/**
 * Marks `held` holds past their expiry as `expired` (they stopped counting at their expiry already) and empties their
 * holders, tells the pages showing their resources, and deletes released and expired holds ended a week ago. At most
 * `limit` per run, the oldest first.
 */
export async function sweepHolds(ctx: ServiceContext, now = new Date(), limit = SWEEP_LIMIT): Promise<{ expired: number, deleted: number }> {
  const due = ctx.db.select({ id: holds.id }).from(holds).where(and(eq(holds.status, 'held'), lt(holds.expiresAt, now))).orderBy(asc(holds.expiresAt)).limit(limit)
  const expired = await ctx.db.update(holds).set({ status: 'expired', holders: [], endedAt: now })
    .where(and(inArray(holds.id, due), eq(holds.status, 'held'))).returning({ owner: holds.owner, resource: holds.resource })
  const byOwner = new Map<string, string[]>()
  for (const row of expired) byOwner.set(row.owner, [...byOwner.get(row.owner) ?? [], row.resource])
  for (const [owner, resources] of byOwner) await changed(ctx, owner, resources)
  const old = ctx.db.select({ id: holds.id }).from(holds).where(and(inArray(holds.status, ['released', 'expired']), lt(holds.endedAt, new Date(now.getTime() - ENDED_KEPT_MS)))).limit(limit)
  const deleted = await ctx.db.delete(holds).where(inArray(holds.id, old)).returning({ id: holds.id })
  if (expired.length) log.info('holds expired', { expired: expired.length })
  return { expired: expired.length, deleted: deleted.length }
}

registerCoreSchedule({
  name: 'holds.sweep',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await sweepHolds(ctx)
  }
})

// A plugin's holds, backed up and forgotten when it is uninstalled: installed again, it starts with nothing held.
registerPluginOwnedData({
  key: 'holds',
  backup: async (db, plugin): Promise<Record<string, unknown[]>> => {
    const own = await db.select().from(holds).where(eq(holds.owner, plugin))
    return own.length ? { [getTableName(holds)]: own } : {}
  },
  forget: async (tx, plugin) => ({ holds: (await tx.delete(holds).where(eq(holds.owner, plugin)).returning({ id: holds.id })).length })
})
