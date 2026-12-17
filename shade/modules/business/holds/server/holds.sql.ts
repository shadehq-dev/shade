import { sql } from 'drizzle-orm'
import { check, customType, index, integer, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id } from '../../../../kernel/db/columns.ts'

/** Postgres's range of moments (`tstzrange`); read through `starts_at` and `ends_at`, never parsed. */
const tstzrange = customType<{ data: string, driverData: string }>({ dataType: () => 'tstzrange' })

/**
 * Where a hold is in its life (decision 0002 point 21.5):
 * - `held`: counts until `expires_at`, then no more (the sweep marks it `expired`);
 * - `confirmed`: counts with no end, until it is released (a booked time, a sold ticket);
 * - `taken`: confirmed, and the module took what it held out of its own count in the same transaction (stock sold):
 *   kept as proof, no longer counted;
 * - `released`, `expired`: ended, counted no more.
 */
export const holdStatusEnum = pgEnum('hold_status', ['held', 'confirmed', 'taken', 'released', 'expired'])

/*
 * Holds (decision 0002 point 21.5): N of a module's resource until an expiry, or a time range of it. Holds keep no
 * catalogue of resources: a module names its own (`sku:ABC`, `calendar:default`) and gives the capacity with each hold,
 * from its own data. A hold is taken under a lock per resource after counting what is held, so the last place is
 * never held twice.
 */
export const holds = pgTable('holds', {
  id: id(),
  /** The module that holds it; a module only ever reaches its own holds. */
  owner: text('owner').notNull(),
  /** The module's name for what is held. */
  resource: text('resource').notNull(),
  quantity: integer('quantity').notNull().default(1),
  /** A time range's start and end (end not included), or both null for a count. */
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  /** The same range as Postgres's `tstzrange`, for the overlap test and its index. */
  during: tstzrange('during').generatedAlwaysAs(sql`tstzrange(starts_at, ends_at, '[)')`),
  /**
   * Who holds it, as the module's keys (`contact:<id>`, `ip:<visitor key>`), for a quota per holder. Emptied when the
   * hold ends or is taken: a quota counts only running holds, and an ended hold keeps nobody's key.
   */
  holders: text('holders').array().notNull().default(sql`'{}'::text[]`),
  /** The module's name for holds that go together (an order's), released and read as one. */
  group: text('group'),
  status: holdStatusEnum('status').notNull().default('held'),
  /** When a `held` hold stops counting; none once confirmed. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  createdAt: createdAt()
}, t => [
  index('holds_resource_idx').on(t.owner, t.resource, t.status),
  index('holds_group_idx').on(t.owner, t.group),
  index('holds_during_idx').using('gist', t.during),
  index('holds_expiring_idx').on(t.expiresAt).where(sql`${t.status} = 'held'`),
  index('holds_holders_idx').using('gin', t.holders),
  check('holds_quantity_check', sql`${t.quantity} > 0`),
  check('holds_range_check', sql`(${t.startsAt} is null) = (${t.endsAt} is null) and (${t.startsAt} is null or ${t.startsAt} < ${t.endsAt})`),
  check('holds_expiry_check', sql`${t.status} <> 'held' or ${t.expiresAt} is not null`)
])

/**
 * Where a claim on a waitlist is (decision 0002 point 21.5): `waiting` in line; `offered` a hold that expires
 * (`offer_hold_id`); `accepted` when that hold was confirmed; `withdrawn` by the module; `lapsed` when the offer ran out.
 */
export const holdClaimStatusEnum = pgEnum('hold_claim_status', ['waiting', 'offered', 'accepted', 'withdrawn', 'lapsed'])

/*
 * Waitlists (decision 0002 point 21.5): ordered claims on a module's resource, or on a time range of it, by one holder
 * each. When room comes free, the module offers it to the first claims in line (`offerNext`): each gets a hold that
 * expires, which the claimant accepts or lets lapse.
 */
export const holdClaims = pgTable('hold_claims', {
  id: id(),
  owner: text('owner').notNull(),
  resource: text('resource').notNull(),
  quantity: integer('quantity').notNull().default(1),
  /** The time range claimed, or both null for a count. */
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  /** Who waits, as the module's key (`contact:<id>`); emptied once the claim ends. */
  holder: text('holder'),
  /** The module's name for what the claim is for (its own record), given back with the offer. */
  group: text('group'),
  status: holdClaimStatusEnum('status').notNull().default('waiting'),
  /** The hold offered, while the claim is offered or accepted. */
  offerHoldId: uuid('offer_hold_id').references(() => holds.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  endedAt: timestamp('ended_at', { withTimezone: true })
}, t => [
  index('hold_claims_line_idx').on(t.owner, t.resource, t.status, t.createdAt),
  index('hold_claims_group_idx').on(t.owner, t.group),
  check('hold_claims_quantity_check', sql`${t.quantity} > 0`),
  check('hold_claims_range_check', sql`(${t.startsAt} is null) = (${t.endsAt} is null) and (${t.startsAt} is null or ${t.startsAt} < ${t.endsAt})`)
])
