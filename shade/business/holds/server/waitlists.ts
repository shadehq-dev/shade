import { and, asc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm'
import { inTransaction, pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { advisoryLock } from '../../../kernel/db/index.ts'
import { isShadeError } from '../../../kernel/errors.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { confirmHold, hold, releaseHold, type Hold, type TimeRange } from './holds.ts'
import { holdClaims, holds } from './holds.sql.ts'

/*
 * Waitlists (decision 0055 point 7.5): a feature of holds. A claim waits in line for one of the plugin's resources,
 * or a time range of it. When room comes free (SHADE tells the plugin with the event `holds.hold.freed`), the plugin
 * offers it to the first claims in line (`offerNext`): each gets a hold that expires, which the claimant accepts
 * (`acceptOffer`) or lets lapse; a lapsed offer frees its room again, so the next in line is offered it. The line is
 * kept strictly: a first claim that doesn't fit stops the offers, rather than letting a smaller one past it.
 */

type ClaimRow = typeof holdClaims.$inferSelect

export type ClaimStatus = ClaimRow['status']

export interface Claim {
  id: string
  resource: string
  quantity: number
  start: string | null
  end: string | null
  holder: string | null
  group: string | null
  status: ClaimStatus
  /** The hold offered, while offered or accepted. */
  offerHoldId: string | null
  createdAt: string
}

export interface ClaimInput {
  resource: string
  quantity?: number
  during?: TimeRange
  /** Who waits, as the plugin's key (`contact:<id>`): one running claim per holder for the same resource and range. */
  holder: string
  /** The plugin's name for what the claim is for (its own record), given back with the offer's hold. */
  group?: string
}

export interface OfferOptions {
  /** How many the resource has, from the plugin's own data. */
  capacity: number
  /** Offer only claims on this time range; left out, claims on the resource as a count. */
  during?: TimeRange
  bufferMinutes?: number
  /** How long an offer stays open before it lapses. */
  offerMinutes: number
}

export interface Offer {
  claim: Claim
  hold: Hold
}

const KEY = /^[^\p{Cc}]{1,200}$/u

const toClaim = (row: ClaimRow): Claim => ({
  id: row.id,
  resource: row.resource,
  quantity: row.quantity,
  start: toIsoOrNull(row.startsAt),
  end: toIsoOrNull(row.endsAt),
  holder: row.holder,
  group: row.group,
  status: row.status,
  offerHoldId: row.offerHoldId,
  createdAt: toIso(row.createdAt)
})

function ownerOf(ctx: ServiceContext, what: string): string {
  const owner = pluginOfContext(ctx)
  if (!owner) throw new Error(`${what} needs the context SHADE gave the plugin’s code: not one made up`)
  return owner
}

function assertKey(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !KEY.test(value)) throw new Error(`${what} is 1 to 200 characters: "${String(value)}" is not`)
}

/** Claims on exactly this range, or on the resource as a count. */
const onRange = (during: TimeRange | undefined): SQL => during
  ? and(eq(holdClaims.startsAt, during.start), eq(holdClaims.endsAt, during.end))!
  : and(isNull(holdClaims.startsAt), isNull(holdClaims.endsAt))!

const ownClaim = (owner: string, id: string): SQL => and(eq(holdClaims.owner, owner), eq(holdClaims.id, /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : '00000000-0000-0000-0000-000000000000'))!

/** How many running claims are in line before `row` (1 for the first). */
async function positionOf(ctx: ServiceContext, row: ClaimRow): Promise<number> {
  const [ahead] = await ctx.db.select({ count: sql<number>`count(*)::int` }).from(holdClaims).where(and(
    eq(holdClaims.owner, row.owner),
    eq(holdClaims.resource, row.resource),
    onRange(row.startsAt && row.endsAt ? { start: row.startsAt, end: row.endsAt } : undefined),
    eq(holdClaims.status, 'waiting'),
    sql`(${holdClaims.createdAt}, ${holdClaims.id}) < (${row.createdAt.toISOString()}::timestamptz, ${row.id}::uuid)`
  ))
  return (ahead?.count ?? 0) + 1
}

/**
 * Puts `holder` in line for the plugin's `resource` (or a time range of it). A holder with a running claim (waiting or
 * offered) on the same resource and range gets that one back. With the claim's place in line (1 for the first).
 */
export async function claim(ctx: ServiceContext, input: ClaimInput): Promise<Claim & { position: number }> {
  const owner = ownerOf(ctx, 'claim')
  const quantity = input.quantity ?? 1
  assertKey(input.resource, 'A resource')
  assertKey(input.holder, 'A holder')
  if (input.group !== undefined) assertKey(input.group, 'A group')
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('A quantity is a whole number of at least 1')
  if (input.during && !(input.during.start < input.during.end)) throw new Error('A time range ends after it starts')
  return inTransaction(ctx, async (inTx) => {
    await advisoryLock(inTx.db, `holds:holder:${owner}:${input.holder}`)
    const [running] = await inTx.db.select().from(holdClaims).where(and(
      eq(holdClaims.owner, owner), eq(holdClaims.resource, input.resource), onRange(input.during),
      eq(holdClaims.holder, input.holder), inArray(holdClaims.status, ['waiting', 'offered'])
    ))
    const row = running ?? (await inTx.db.insert(holdClaims).values({
      owner,
      resource: input.resource,
      quantity,
      startsAt: input.during?.start ?? null,
      endsAt: input.during?.end ?? null,
      holder: input.holder,
      group: input.group ?? null
    }).returning())[0]!
    return { ...toClaim(row), position: row.status === 'waiting' ? await positionOf(inTx, row) : 0 }
  })
}

/**
 * Offers the room free now to the first claims in line on the plugin's `resource` (and range): each, while it fits in
 * `capacity`, gets a hold of its quantity that expires after `offerMinutes`, held by its holder in its group. Stops at
 * the first that doesn't fit. Under the resource's lock, so offers and holds never take the same room. The offers made.
 */
export async function offerNext(ctx: ServiceContext, resource: string, options: OfferOptions, now = new Date()): Promise<Offer[]> {
  const owner = ownerOf(ctx, 'offerNext')
  assertKey(resource, 'A resource')
  if (!Number.isSafeInteger(options.offerMinutes) || options.offerMinutes < 1) throw new Error('An offer lasts a whole number of minutes, at least 1')
  return inTransaction(ctx, async (inTx) => {
    await advisoryLock(inTx.db, `holds:resource:${owner}:${resource}`)
    const line = await inTx.db.select().from(holdClaims).where(and(eq(holdClaims.owner, owner), eq(holdClaims.resource, resource), onRange(options.during), eq(holdClaims.status, 'waiting')))
      .orderBy(asc(holdClaims.createdAt), asc(holdClaims.id)).limit(50)
    const offers: Offer[] = []
    for (const row of line) {
      let offered: Hold
      try {
        offered = await hold(inTx, {
          resource,
          quantity: row.quantity,
          capacity: options.capacity,
          ...(options.during ? { during: options.during } : {}),
          ...(options.during && options.bufferMinutes !== undefined ? { bufferMinutes: options.bufferMinutes } : {}),
          expiresAt: new Date(now.getTime() + options.offerMinutes * 60_000),
          ...(row.holder ? { holders: [row.holder] } : {}),
          ...(row.group ? { group: row.group } : {})
        }, now)
      } catch (error) {
        if (isShadeError(error) && error.key === 'holds.errors.full') break
        throw error
      }
      const [updated] = await inTx.db.update(holdClaims).set({ status: 'offered', offerHoldId: offered.id }).where(eq(holdClaims.id, row.id)).returning()
      offers.push({ claim: toClaim(updated!), hold: offered })
    }
    return offers
  })
}

/**
 * Accepts an offered claim: its hold is confirmed (it counts until released) and the claim is over, keeping nobody's
 * key. Null when it can't: not offered, the offer lapsed, unknown or another plugin's.
 */
export async function acceptOffer(ctx: ServiceContext, id: string, now = new Date()): Promise<Hold | null> {
  const owner = ownerOf(ctx, 'acceptOffer')
  return inTransaction(ctx, async (inTx) => {
    const [row] = await inTx.db.select().from(holdClaims).where(and(ownClaim(owner, id), eq(holdClaims.status, 'offered'))).for('update')
    if (!row?.offerHoldId) return null
    const confirmed = await confirmHold(inTx, row.offerHoldId, {}, now)
    if (!confirmed) return null
    await inTx.db.update(holdClaims).set({ status: 'accepted', holder: null, endedAt: now }).where(eq(holdClaims.id, row.id))
    return confirmed
  })
}

/** Takes a waiting or offered claim out of line, releasing its offer. The claim, or null when none was running. */
export async function withdrawClaim(ctx: ServiceContext, id: string, now = new Date()): Promise<Claim | null> {
  const owner = ownerOf(ctx, 'withdrawClaim')
  return inTransaction(ctx, async (inTx) => {
    const [row] = await inTx.db.update(holdClaims).set({ status: 'withdrawn', holder: null, endedAt: now })
      .where(and(ownClaim(owner, id), inArray(holdClaims.status, ['waiting', 'offered']))).returning()
    if (!row) return null
    if (row.offerHoldId) await releaseHold(inTx, row.offerHoldId, now)
    return toClaim(row)
  })
}

/** The plugin's claims of `group`, in any status, oldest first. */
export async function groupClaims(ctx: ServiceContext, group: string): Promise<Claim[]> {
  const owner = ownerOf(ctx, 'groupClaims')
  assertKey(group, 'A group')
  const rows = await ctx.db.select().from(holdClaims).where(and(eq(holdClaims.owner, owner), eq(holdClaims.group, group))).orderBy(asc(holdClaims.createdAt), asc(holdClaims.id))
  return rows.map(toClaim)
}

/**
 * The sweep's part: offered claims whose hold is no longer held (it expired, or was released) lapse and keep nobody's
 * key; waiting claims on a time range that has started end as lapsed too. Their freed room was told by the holds.
 */
export async function lapseClaims(ctx: ServiceContext, now: Date): Promise<number> {
  const offered = await ctx.db.update(holdClaims).set({ status: 'lapsed', holder: null, endedAt: now }).where(and(
    eq(holdClaims.status, 'offered'),
    sql`not exists (select 1 from ${holds} where ${holds.id} = ${holdClaims.offerHoldId} and (${holds.status} = 'confirmed' or (${holds.status} = 'held' and ${holds.expiresAt} > ${now.toISOString()}::timestamptz)))`
  )).returning({ id: holdClaims.id })
  const started = await ctx.db.update(holdClaims).set({ status: 'lapsed', holder: null, endedAt: now })
    .where(and(eq(holdClaims.status, 'waiting'), lt(holdClaims.startsAt, now))).returning({ id: holdClaims.id })
  return offered.length + started.length
}
