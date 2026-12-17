import { and, eq, getTableName } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import { BaseUpdatedAt } from '../../../../kernel/common.ts'
import { inTransaction, requireModuleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import { assertUnchangedSince, changedMeanwhile, parseInput } from '../../../../kernel/errors.ts'
import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { toIso } from '../../../../kernel/service-helpers.ts'
import { localParts } from '../../../../kernel/time.ts'
import { readSiteSettings } from '../../../../modules/settings/settings/server/index.ts'
import { closedRules, TimeRules, withoutPast } from '../shared/time-rules.ts'
import { timeRules } from './time-rules.sql.ts'
import { db, own } from './data.ts'

/*
 * Time rules (decision 0002 point 21.4): a module keeps named rules for when something is open, and reads them with
 * the site's time zone, which they are in. What open means for the module (bookable slots, delivery windows) is its
 * own: the browser-safe `periodsOn`, `openIntervals` and `isOpen` answer from the rules. No permission checks here:
 * a module calls these after its own, as with holds.
 */

/** A module's rules, with the site's time zone they are in and when they were last saved. */
export interface TimeRulesRecord {
  key: string
  rules: TimeRules
  timeZone: string
  updatedAt: string
}

/** New rules for a key: the whole rules, with `baseUpdatedAt` as the module's screen read them. */
export const SaveTimeRulesInput = TimeRules.extend({ baseUpdatedAt: BaseUpdatedAt })
export type SaveTimeRulesInput = z.input<typeof SaveTimeRulesInput>

const KEY = /^[a-z0-9][a-z0-9:_-]{0,99}$/

function assertKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || !KEY.test(key)) throw new Error(`Time rules are named with small letters, digits and :_-: "${String(key)}" is not`)
}

const toRecord = (row: typeof timeRules.$inferSelect, timeZone: string): TimeRulesRecord => ({
  key: row.key,
  // Stored rules were checked when saved; reading is lenient about what an older version stored.
  rules: TimeRules.catch(closedRules()).parse(row.rules),
  timeZone,
  updatedAt: toIso(row.updatedAt)
})

/** The module's rules named `key`, or null when it has none of that name (a location without hours of its own). */
export async function findTimeRules(ctx: ServiceContext, key: string): Promise<TimeRulesRecord | null> {
  const owner = requireModuleOfContext(ctx, 'findTimeRules')
  assertKey(key)
  const [row] = await db(ctx).select().from(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key)))
  return row ? toRecord(row, (await readSiteSettings(ctx)).timeZone) : null
}

/** The module's rules named `key`, created closed (open no time) the first time. Safe when two calls race. */
export async function ensureTimeRules(ctx: ServiceContext, key: string): Promise<TimeRulesRecord> {
  const owner = requireModuleOfContext(ctx, 'ensureTimeRules')
  assertKey(key)
  const { timeZone } = await readSiteSettings(ctx)
  await db(ctx).insert(timeRules).values({ owner, key, rules: closedRules() }).onConflictDoNothing()
  const [row] = await db(ctx).select().from(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key)))
  return toRecord(row!, timeZone)
}

/**
 * Replaces the module's rules named `key` (created if new), audited. VALIDATION for rules that can't hold (periods
 * overlapping on a day, an opening without hours). Exceptions that are over are dropped, so they don't count toward
 * the 366. With `baseUpdatedAt` (null: none were stored when the screen read them), rules saved since are not
 * overwritten (CONFLICT `common.errors.changedMeanwhile`).
 */
export async function saveTimeRules(ctx: ServiceContext, key: string, input: SaveTimeRulesInput, now = new Date()): Promise<TimeRulesRecord> {
  const owner = requireModuleOfContext(ctx, 'saveTimeRules')
  assertKey(key)
  const { baseUpdatedAt, ...parsed } = parseInput(SaveTimeRulesInput, input)
  const { timeZone } = await readSiteSettings(ctx)
  const rules = withoutPast(parsed, localParts(now, timeZone).date)
  const row = await inTransaction(ctx, async (inTx) => {
    const [current] = await db(inTx).select().from(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key))).for('update')
    assertUnchangedSince(baseUpdatedAt, current?.updatedAt ?? null)
    const [saved] = current
      ? await db(inTx).update(timeRules).set({ rules }).where(eq(timeRules.id, current.id)).returning()
      : await db(inTx).insert(timeRules).values({ owner, key, rules }).onConflictDoNothing().returning()
    // Made by someone else since this read found none.
    if (!saved) throw changedMeanwhile()
    await recordAudit(inTx, ctx, { action: 'time-rules.update', targetType: 'time-rules', targetId: saved.id, summary: `Changed the opening hours "${key}" of ${owner}` })
    return saved
  })
  return toRecord(row, timeZone)
}

/** Removes the module's rules named `key` (a location that is gone). Whether there were any. */
export async function deleteTimeRules(ctx: ServiceContext, key: string): Promise<boolean> {
  const owner = requireModuleOfContext(ctx, 'deleteTimeRules')
  assertKey(key)
  return (await db(ctx).delete(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key))).returning({ id: timeRules.id })).length > 0
}

// A module's time rules, backed up and forgotten when it is uninstalled.
registerModuleOwnedData({
  key: 'time-rules',
  backup: own(async (db, plugin): Promise<Record<string, unknown[]>> => {
    const own = await db.select().from(timeRules).where(eq(timeRules.owner, plugin))
    return own.length ? { [getTableName(timeRules)]: own } : {}
  }),
  forget: own(async (tx, plugin) => ({ timeRules: (await tx.delete(timeRules).where(eq(timeRules.owner, plugin)).returning({ id: timeRules.id })).length }))
})
