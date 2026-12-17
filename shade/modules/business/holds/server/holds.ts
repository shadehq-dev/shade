import { createHash } from 'node:crypto'
import { and, asc, eq, getTableName, gt, inArray, or, sql, type SQL } from 'drizzle-orm'
import { afterCommit, inTransaction, requireModuleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict } from '../../../../kernel/errors.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import { REALTIME_TOPIC } from '../../../../kernel/modules/define.ts'
import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { toIso, toIsoOrNull } from '../../../../kernel/service-helpers.ts'
import * as z from 'zod'
import { defineEvent, emitEvents } from '../../../../kernel/events/index.ts'
import { realtimeChannel } from '../../../../modules/realtime/realtime/server/index.ts'
import { holdClaims, holds } from './holds.sql.ts'
import { db, own } from './data.ts'

/*
 * Holds (decision 0002 point 21.5): a module holds N of one of its resources until an expiry, or a time range of it,
 * then confirms or releases the hold. Holds keep no catalogue: the module names the resource and gives its capacity
 * with each hold, from its own data. Each hold is taken under a lock per resource, after counting what is held, so the
 * last place is never held twice; a quota per holder limits how many a holder holds at once. Expired holds stop
 * counting at their expiry; a sweep marks them, and pages that show a resource's count hear of every change.
 */

type HoldRow = typeof holds.$inferSelect

/**
 * Room came free on a module's resource: one of its holds was released or expired (decision 0002 point 21.5). Heard
 * only by the module whose hold it was, which offers the room to its waitlist (`offerNext`). No one's key in it.
 */
defineEvent({
  name: 'holds.hold.freed',
  source: 'holds',
  description: 'A module\'s hold was released or expired, so its room is free again',
  data: z.strictObject({ owner: z.string(), resource: z.string(), quantity: z.number().int(), start: z.string().nullable(), end: z.string().nullable() }),
  heardOnlyBy: event => (event.data as { owner: string }).owner
})

/** The `holds.hold.freed` events of holds that ended, in `ctx`'s transaction (also the sweep's, `sweep.ts`). */
export async function freed(ctx: ServiceContext, rows: readonly Pick<HoldRow, 'id' | 'owner' | 'resource' | 'quantity' | 'startsAt' | 'endsAt'>[]): Promise<void> {
  await emitEvents(ctx, rows.map(row => ({
    name: 'holds.hold.freed',
    subject: { type: 'hold', id: row.id },
    data: { owner: row.owner, resource: row.resource, quantity: row.quantity, start: toIsoOrNull(row.startsAt), end: toIsoOrNull(row.endsAt) }
  })))
}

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
  /** The module's name for what is held: `sku:ABC-1`, `calendar:default`. */
  resource: string
  /** How many (default 1). */
  quantity?: number
  /** How many the resource has, from the module's own data; left out, no limit (a quota alone). */
  capacity?: number
  /** A time range of the resource; left out, a count. */
  during?: TimeRange
  /** Minutes kept free before and after a time range: holds closer than that overlap. */
  bufferMinutes?: number
  /** When the hold stops counting unless it is confirmed. */
  expiresAt: Date
  /** Who holds it, as the module's keys (`contact:<id>`, `ip:<visitor key>`), for `quota`. */
  holders?: string[]
  /** At most this many running holds of this resource per holder: one more is refused. */
  quota?: number
  /** The module's name for holds that go together (an order's): read and released as one. */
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

/** The module SHADE made `ctx` for: holds are always a module's own. */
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
 * The realtime topic SHADE tells when a resource's holds change (`sendRealtimeUpdate`'s topics, decision 0013 point
 * 24): `holds:<resource>`, or for a name a topic can't hold, `holds:~` and a hash of it. A route that shows a
 * resource's count names this topic in its `realtime`.
 */
export function holdsTopic(resource: string): string {
  const plain = `holds:${resource}`
  return REALTIME_TOPIC.test(plain) ? plain : `holds:~${createHash('sha256').update(resource).digest('hex').slice(0, 32)}`
}

/** Tells the pages that show `resource`'s count that it changed, once the change commits (also the sweep's). */
export async function changed(ctx: ServiceContext, owner: string, resources: Iterable<string>): Promise<void> {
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

/** A held time range and how many it holds, as `heldRanges` gives them. */
export interface HeldRange {
  start: Date
  end: Date
  quantity: number
}

/**
 * The most of `ranges` held at any one moment of `during`, widened by `bufferMinutes` on both sides: what a time range
 * counts as held, so a 90-minute hold fits two places beside 30-minute holds that follow each other. Ends touching
 * don't overlap (a range ending at 09:30 is no longer held at 09:30). Ranges outside `during` are left out.
 */
export function peakHeld(ranges: readonly HeldRange[], during: TimeRange, bufferMinutes = 0): number {
  const from = during.start.getTime() - bufferMinutes * 60_000
  const to = during.end.getTime() + bufferMinutes * 60_000
  const changes: [at: number, by: number][] = []
  for (const range of ranges) {
    const start = range.start.getTime()
    const end = range.end.getTime()
    if (start >= to || end <= from) continue
    changes.push([Math.max(start, from), range.quantity])
    if (end < to) changes.push([end, -range.quantity])
  }
  // At the same moment ends come before starts: the range ending there is no longer held.
  changes.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let held = 0
  let peak = 0
  for (const [, by] of changes) {
    held += by
    peak = Math.max(peak, held)
  }
  return peak
}

/** The counting holds on time ranges of `resource` that overlap `during` (widened by `bufferMinutes`), earliest first. */
async function rangesHeld(db: DbOrTx, owner: string, resource: string, options: { during: TimeRange, bufferMinutes?: number, at?: Date }): Promise<HeldRange[]> {
  const rows = await db.select({ start: holds.startsAt, end: holds.endsAt, quantity: holds.quantity }).from(holds).where(and(
    eq(holds.owner, owner),
    eq(holds.resource, resource),
    counting(options.at ?? new Date()),
    overlapping(options.during, options.bufferMinutes ?? 0)
  )).orderBy(asc(holds.startsAt))
  return rows.flatMap(row => row.start && row.end ? [{ start: row.start, end: row.end, quantity: row.quantity }] : [])
}

/** Held now (or `at`): the sum of every counting hold, or for a time range the most held at one moment of it. */
async function countHeld(db: DbOrTx, owner: string, resource: string, options: CountOptions): Promise<number> {
  if (options.during) return peakHeld(await rangesHeld(db, owner, resource, { ...options, during: options.during }), options.during, options.bufferMinutes)
  const [row] = await db.select({ held: sql<number>`coalesce(sum(${holds.quantity}), 0)::int` }).from(holds).where(and(
    eq(holds.owner, owner),
    eq(holds.resource, resource),
    counting(options.at ?? new Date())
  ))
  return row?.held ?? 0
}

/**
 * How many of the module's `resource` are held now (or `at`): confirmed holds and held ones not expired; for `during`
 * (widened by `bufferMinutes`), the most held at any one moment of it. The module's free count is its capacity minus this.
 */
export async function heldCount(ctx: ServiceContext, resource: string, options: CountOptions = {}): Promise<number> {
  const owner = requireModuleOfContext(ctx, 'heldCount')
  assertKey(resource, 'A resource')
  assertRange(options.during)
  return countHeld(db(ctx), owner, resource, options)
}

/**
 * The counting holds on time ranges of the module's `resource` that overlap `during` (widened by `bufferMinutes`),
 * earliest first: one read for a page of free times, which the module counts per slot itself with `peakHeld`, as
 * `hold` counts.
 */
export async function heldRanges(ctx: ServiceContext, resource: string, options: { during: TimeRange, bufferMinutes?: number, at?: Date }): Promise<HeldRange[]> {
  const owner = requireModuleOfContext(ctx, 'heldRanges')
  assertKey(resource, 'A resource')
  assertRange(options.during)
  return rangesHeld(db(ctx), owner, resource, options)
}

/**
 * `heldCount` for many of the module's resources at once (a stock list): each resource with how many are held, 0 for
 * none. No time ranges: for counts.
 */
export async function heldCounts(ctx: ServiceContext, resources: readonly string[], options: { at?: Date } = {}): Promise<Map<string, number>> {
  const owner = requireModuleOfContext(ctx, 'heldCounts')
  for (const resource of resources) assertKey(resource, 'A resource')
  const counts = new Map(resources.map(resource => [resource, 0]))
  if (!resources.length) return counts
  const rows = await db(ctx).select({ resource: holds.resource, held: sql<number>`sum(${holds.quantity})::int` }).from(holds)
    .where(and(eq(holds.owner, owner), inArray(holds.resource, [...new Set(resources)]), counting(options.at ?? new Date())))
    .groupBy(holds.resource)
  for (const row of rows) counts.set(row.resource, row.held)
  return counts
}

/**
 * Holds `quantity` of the module's `resource` until `expiresAt`, in `ctx`'s transaction when it is on one. Under a lock
 * per holder and per resource (in that order, so callers never deadlock): with `quota`, refused when a holder already
 * has that many running holds of the resource (CONFLICT `holds.errors.quota`); with `capacity`, refused when fewer than
 * `quantity` are free, for a time range at the moment of `during` (with its buffer) when the most are held (CONFLICT `holds.errors.full`, with
 * `available`). Programming errors (a bad name, an expiry in the past) throw plain errors.
 */
export async function hold(ctx: ServiceContext, input: HoldInput, now = new Date()): Promise<Hold> {
  const owner = requireModuleOfContext(ctx, 'hold')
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
    for (const holder of holders) await advisoryLock(db(inTx), `holds:holder:${owner}:${holder}`)
    await advisoryLock(db(inTx), `holds:resource:${owner}:${input.resource}`)
    if (input.quota !== undefined) {
      for (const holder of holders) {
        const [row] = await db(inTx).select({ running: sql<number>`count(*)::int` }).from(holds).where(and(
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
      const available = Math.max(input.capacity - await countHeld(db(inTx), owner, input.resource, { during: input.during, bufferMinutes: input.bufferMinutes, at: now }), 0)
      if (available < quantity) {
        throw conflict({ key: 'holds.errors.full', params: { available } }, available ? `Only ${available} left` : 'None left')
      }
    }
    const [row] = await db(inTx).insert(holds).values({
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

/** One of the module's own holds, or none for an id that is not a uuid or not its own. */
const ownHold = (owner: string, id: string): SQL => and(eq(holds.owner, owner), eq(holds.id, /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : '00000000-0000-0000-0000-000000000000'))!

/**
 * Confirms one of the module's holds: a `held` one before its expiry, or, with `taken`, a confirmed one. A confirmed
 * hold counts until it is released; with `taken` the module took what it held out of its own count in this
 * transaction (stock sold), so the hold is kept as proof and counts no more. Null when it can't be confirmed: expired,
 * released, taken already, unknown or another module's.
 */
export async function confirmHold(ctx: ServiceContext, id: string, options: { taken?: boolean } = {}, now = new Date()): Promise<Hold | null> {
  const owner = requireModuleOfContext(ctx, 'confirmHold')
  const from = or(and(eq(holds.status, 'held'), gt(holds.expiresAt, now)), options.taken ? eq(holds.status, 'confirmed') : undefined)
  const [row] = await db(ctx).update(holds).set({
    status: options.taken ? 'taken' : 'confirmed',
    expiresAt: null,
    confirmedAt: sql`coalesce(${holds.confirmedAt}, ${now.toISOString()}::timestamptz)`,
    ...(options.taken ? { holders: [], endedAt: now } : {})
  }).where(and(ownHold(owner, id), from)).returning()
  if (!row) return null
  await changed(ctx, owner, [row.resource])
  return toHold(row)
}

/** Ends running holds matching `where`: they count no more and keep nobody's key; the module hears its room is free. */
async function release(ctx: ServiceContext, owner: string, where: SQL, now: Date): Promise<Hold[]> {
  return inTransaction(ctx, async (inTx) => {
    // Held ones already past their expiry freed their room then: the sweep tells of those.
    const rows = await db(inTx).update(holds).set({ status: 'released', expiresAt: null, holders: [], endedAt: now })
      .where(and(eq(holds.owner, owner), inArray(holds.status, ['held', 'confirmed']), where)).returning()
    await changed(inTx, owner, rows.map(row => row.resource))
    await freed(inTx, rows)
    return rows.map(toHold)
  })
}

/** Releases one of the module's held or confirmed holds. Null when there was none to release (ended, unknown, another module's). */
export async function releaseHold(ctx: ServiceContext, id: string, now = new Date()): Promise<Hold | null> {
  const owner = requireModuleOfContext(ctx, 'releaseHold')
  return (await release(ctx, owner, ownHold(owner, id), now))[0] ?? null
}

/** Releases every held or confirmed hold of the module's `group`; the ones it released. */
export async function releaseGroup(ctx: ServiceContext, group: string, now = new Date()): Promise<Hold[]> {
  const owner = requireModuleOfContext(ctx, 'releaseGroup')
  assertKey(group, 'A group')
  return release(ctx, owner, eq(holds.group, group), now)
}

/**
 * Moves the expiry of the module's `group`'s holds that are still held to `expiresAt` (an order approved after it waited:
 * its payment window). Only holds still running: one past its expiry freed its room then, and stays expired. The ones
 * it moved.
 */
export async function extendGroup(ctx: ServiceContext, group: string, expiresAt: Date, now = new Date()): Promise<Hold[]> {
  const owner = requireModuleOfContext(ctx, 'extendGroup')
  assertKey(group, 'A group')
  if (!(expiresAt > now)) throw new Error('extendGroup needs an expiry in the future')
  const rows = await db(ctx).update(holds).set({ expiresAt })
    .where(and(eq(holds.owner, owner), eq(holds.group, group), eq(holds.status, 'held'), gt(holds.expiresAt, now))).returning()
  return rows.map(toHold)
}

/** The module's holds of `group`, in any status, by resource. */
export async function groupHolds(ctx: ServiceContext, group: string): Promise<Hold[]> {
  const owner = requireModuleOfContext(ctx, 'groupHolds')
  assertKey(group, 'A group')
  const rows = await db(ctx).select().from(holds).where(and(eq(holds.owner, owner), eq(holds.group, group))).orderBy(asc(holds.resource), asc(holds.createdAt))
  return rows.map(toHold)
}

// A module's holds, backed up and forgotten when it is uninstalled: installed again, it starts with nothing held.
registerModuleOwnedData({
  key: 'holds',
  backup: own(async (db, plugin): Promise<Record<string, unknown[]>> => {
    const own = await db.select().from(holds).where(eq(holds.owner, plugin))
    const claims = await db.select().from(holdClaims).where(eq(holdClaims.owner, plugin))
    return { ...(own.length ? { [getTableName(holds)]: own } : {}), ...(claims.length ? { [getTableName(holdClaims)]: claims } : {}) }
  }),
  forget: own(async (tx, plugin) => ({
    holdClaims: (await tx.delete(holdClaims).where(eq(holdClaims.owner, plugin)).returning({ id: holdClaims.id })).length,
    holds: (await tx.delete(holds).where(eq(holds.owner, plugin)).returning({ id: holds.id })).length
  }))
})
