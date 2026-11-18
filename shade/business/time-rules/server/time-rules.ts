import { and, eq, getTableName } from 'drizzle-orm'
import type * as z from 'zod'
import { BaseUpdatedAt } from '../../../kernel/common.ts'
import { inTransaction, pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { assertUnchangedSince, changedMeanwhile, parseInput } from '../../../kernel/errors.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { toIso } from '../../../kernel/service-helpers.ts'
import { localParts } from '../../../kernel/time.ts'
import { recordAudit } from '../../../features/audit/server/index.ts'
import { readSiteSettings } from '../../../features/settings/server/index.ts'
import { closedRules, TimeRules, withoutPast } from '../shared/time-rules.ts'
import { timeRules } from './time-rules.sql.ts'

/*
 * Time rules (decision 0055 point 7.4): a plugin keeps named rules for when something is open, and reads them with
 * the site's time zone, which they are in. What open means for the plugin (bookable slots, delivery windows) is its
 * own: the browser-safe `periodsOn`, `openIntervals` and `isOpen` answer from the rules. No permission checks here:
 * a plugin calls these after its own, as with holds.
 */

/** A plugin's rules, with the site's time zone they are in and when they were last saved. */
export interface TimeRulesRecord {
  key: string
  rules: TimeRules
  timeZone: string
  updatedAt: string
}

/** New rules for a key: the whole rules, with `baseUpdatedAt` as the plugin's screen read them. */
export const SaveTimeRulesInput = TimeRules.extend({ baseUpdatedAt: BaseUpdatedAt })
export type SaveTimeRulesInput = z.input<typeof SaveTimeRulesInput>

const KEY = /^[a-z0-9][a-z0-9:_-]{0,99}$/

function ownerOf(ctx: ServiceContext, what: string): string {
  const owner = pluginOfContext(ctx)
  if (!owner) throw new Error(`${what} needs the context SHADE gave the plugin’s code: not one made up`)
  return owner
}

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

/** The plugin's rules named `key`, or null when it has none of that name (a location without hours of its own). */
export async function findTimeRules(ctx: ServiceContext, key: string): Promise<TimeRulesRecord | null> {
  const owner = ownerOf(ctx, 'findTimeRules')
  assertKey(key)
  const [row] = await ctx.db.select().from(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key)))
  return row ? toRecord(row, (await readSiteSettings(ctx.db)).timeZone) : null
}

/** The plugin's rules named `key`, created closed (open no time) the first time. Safe when two calls race. */
export async function ensureTimeRules(ctx: ServiceContext, key: string): Promise<TimeRulesRecord> {
  const owner = ownerOf(ctx, 'ensureTimeRules')
  assertKey(key)
  const { timeZone } = await readSiteSettings(ctx.db)
  await ctx.db.insert(timeRules).values({ owner, key, rules: closedRules() }).onConflictDoNothing()
  const [row] = await ctx.db.select().from(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key)))
  return toRecord(row!, timeZone)
}

/**
 * Replaces the plugin's rules named `key` (created if new), audited. VALIDATION for rules that can't hold (periods
 * overlapping on a day, an opening without hours). Exceptions that are over are dropped, so they don't count toward
 * the 366. With `baseUpdatedAt` (null: none were stored when the screen read them), rules saved since are not
 * overwritten (CONFLICT `common.errors.changedMeanwhile`).
 */
export async function saveTimeRules(ctx: ServiceContext, key: string, input: SaveTimeRulesInput, now = new Date()): Promise<TimeRulesRecord> {
  const owner = ownerOf(ctx, 'saveTimeRules')
  assertKey(key)
  const { baseUpdatedAt, ...parsed } = parseInput(SaveTimeRulesInput, input)
  const { timeZone } = await readSiteSettings(ctx.db)
  const rules = withoutPast(parsed, localParts(now, timeZone).date)
  const row = await inTransaction(ctx, async (inTx) => {
    const [current] = await inTx.db.select().from(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key))).for('update')
    assertUnchangedSince(baseUpdatedAt, current?.updatedAt ?? null)
    const [saved] = current
      ? await inTx.db.update(timeRules).set({ rules }).where(eq(timeRules.id, current.id)).returning()
      : await inTx.db.insert(timeRules).values({ owner, key, rules }).onConflictDoNothing().returning()
    // Made by someone else since this read found none.
    if (!saved) throw changedMeanwhile()
    await recordAudit(inTx.db, ctx, { action: 'time-rules.update', targetType: 'time-rules', targetId: saved.id, summary: `Changed the opening hours "${key}" of ${owner}` })
    return saved
  })
  return toRecord(row, timeZone)
}

/** Removes the plugin's rules named `key` (a location that is gone). Whether there were any. */
export async function deleteTimeRules(ctx: ServiceContext, key: string): Promise<boolean> {
  const owner = ownerOf(ctx, 'deleteTimeRules')
  assertKey(key)
  return (await ctx.db.delete(timeRules).where(and(eq(timeRules.owner, owner), eq(timeRules.key, key))).returning({ id: timeRules.id })).length > 0
}

// A plugin's time rules, backed up and forgotten when it is uninstalled.
registerPluginOwnedData({
  key: 'time-rules',
  backup: async (db, plugin): Promise<Record<string, unknown[]>> => {
    const own = await db.select().from(timeRules).where(eq(timeRules.owner, plugin))
    return own.length ? { [getTableName(timeRules)]: own } : {}
  },
  forget: async (tx, plugin) => ({ timeRules: (await tx.delete(timeRules).where(eq(timeRules.owner, plugin)).returning({ id: timeRules.id })).length })
})
