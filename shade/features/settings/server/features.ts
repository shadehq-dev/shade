import { eq } from 'drizzle-orm'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { advisoryLock } from '../../../kernel/db/index.ts'
import { isOptionalFeature, knownFeatures, optionalFeatures, setFeatureSwitch } from '../../../kernel/features.ts'
import { forbidden, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { SetFeatureInput, type FeatureInfo, type FeatureProblem } from '../shared/features.ts'
import { featureSwitches } from './features.sql.ts'

/*
 * Switching optional core features on and off (decision 0004, point 20.5) and pausing and resuming them (point 6). The
 * `feature_switches` table says which are off or paused; the feature switch (kernel/features.ts) enforces it in every
 * container: routes, schedules, queues, listeners of core events and plugins' calls into the feature's capability. Rows
 * and tables of a feature that is off or paused stay.
 *
 * Who pauses: only the worker's health round (`features/plugin-manager/server/feature-health.ts`), as the system, on the
 * one worker that holds the schedule's lease. It calls `pauseFeature`; an admin calls `resumeFeature`. Nothing else
 * pauses, and a paused feature stays paused until an admin resumes it (no flapping).
 */

/** What the table holds for a feature: the health round reads it to count from the last resume and to know what is paused. */
export interface FeatureSwitchRow {
  name: string
  enabled: boolean
  pausedAt: Date | null
  pausedReason: FeatureProblem[]
  resumedAt: Date | null
}

/** Every stored row of an optional feature (the others are ignored, as the switch ignores them). */
export async function featureSwitchRows(db: DbOrTx): Promise<FeatureSwitchRow[]> {
  return (await db.select().from(featureSwitches)).filter(row => isOptionalFeature(row.name)).map(row => ({
    name: row.name,
    enabled: row.enabled,
    pausedAt: row.pausedAt,
    pausedReason: row.pausedReason ?? [],
    resumedAt: row.resumedAt
  }))
}

/** The optional features with their state, from Postgres. */
async function states(db: DbOrTx): Promise<FeatureInfo[]> {
  const rows = new Map((await featureSwitchRows(db)).map(row => [row.name, row]))
  return optionalFeatures().map((name) => {
    const row = rows.get(name)
    const enabled = row?.enabled ?? true
    const pausedAt = enabled ? row?.pausedAt ?? null : null
    return {
      name,
      enabled,
      state: !enabled ? 'off' : pausedAt ? 'paused' : 'on',
      pausedAt: pausedAt?.toISOString() ?? null,
      pausedReason: pausedAt ? row?.pausedReason ?? [] : []
    }
  })
}

/**
 * Reads which features are off or paused and sets the feature switch: at start, after each change, when another
 * container announces one (the `features` message) and at the 60-second safety re-read (decision 0003 point 3). A row
 * for a feature that cannot be switched off is ignored.
 */
export async function refreshFeatureSwitch(db: DbOrTx): Promise<void> {
  const rows = await featureSwitchRows(db)
  setFeatureSwitch(rows.filter(row => !row.enabled).map(row => row.name), rows.filter(row => row.enabled && row.pausedAt).map(row => row.name))
}

/** The optional features and their state, for the Settings screen. Permission: `features.manage`. */
export async function listFeatures(ctx: ServiceContext): Promise<FeatureInfo[]> {
  assertCan(ctx.actor, 'features.manage')
  return states(ctx.db)
}

/** The names of the features that are off, for the admin's switch (it hides their screens). Any signed-in user. */
export async function listOffFeatures(ctx: ServiceContext): Promise<string[]> {
  assertSignedIn(ctx.actor)
  return (await states(ctx.db)).filter(feature => feature.state === 'off').map(feature => feature.name)
}

/** Refuses a name that is no optional feature: NOT_FOUND for one no feature has, VALIDATION for a required one. */
function assertOptional(name: string): void {
  if (isOptionalFeature(name)) return
  // Only the features the decision names can go off or be paused; any other name is either a required part or none at all.
  if (!knownFeatures().includes(name)) throw notFound({ key: 'settings.errors.noFeature', params: { feature: name } }, `There is no feature "${name}"`)
  throw validation({ key: 'settings.errors.featureRequired', params: { feature: name } }, `"${name}" can't be switched off: SHADE needs it`)
}

/**
 * Switches an optional feature on or off.
 * - Permission: `features.manage`. VALIDATION for a feature that cannot be switched off (the kernel, the team, audit,
 *   settings, errors, privacy, retention, entries, publishing…); NOT_FOUND for a name no feature has.
 * - Audit `features.enable` / `features.disable`; nothing is written or audited when the state already is the asked one.
 * - Switching off clears a pause (off is the stronger choice). Switching on again starts fresh: it keeps when, as a
 *   resume does, so the health round counts only what fails from then on (what failed before, or the last run of a
 *   schedule that never ran while it was off, would pause it again at once).
 * - Then this container reads the switch again and the others hear it (`features` message).
 * - Its rows and tables stay.
 */
export async function setFeature(ctx: ServiceContext, name: string, input: SetFeatureInput): Promise<FeatureInfo[]> {
  assertCan(ctx.actor, 'features.manage')
  const { enabled } = parseInput(SetFeatureInput, input)
  assertOptional(name)
  const changed = await ctx.db.transaction(async (tx) => {
    // One switch at a time.
    await advisoryLock(tx, 'features')
    const [row] = await tx.select().from(featureSwitches).where(eq(featureSwitches.name, name))
    if ((row?.enabled ?? true) === enabled) return false
    const values = { enabled, updatedBy: teamMemberIdOf(ctx), ...(enabled ? { resumedAt: new Date() } : { pausedAt: null, pausedReason: null }) }
    await tx.insert(featureSwitches).values({ name, ...values })
      .onConflictDoUpdate({ target: featureSwitches.name, set: { ...values, updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: enabled ? 'features.enable' : 'features.disable',
      targetType: 'feature',
      targetId: name,
      summary: `Switched the ${name} feature ${enabled ? 'on' : 'off'}`
    })
    return true
  })
  if (changed) {
    await refreshFeatureSwitch(ctx.db)
    announce(ctx, 'features', enabled ? 'enabled' : 'disabled')
  }
  return states(ctx.db)
}

/**
 * Pauses an optional feature that keeps failing (decision 0004, point 20.6): called by the worker's health round as the
 * system, never by a person or a plugin (FORBIDDEN for any other actor). `reason` is what it measured. Does nothing
 * for a feature that is off, already paused or required. Audited (`features.pause`, by the system); then this container
 * reads the switch again and the others hear it. Returns whether it paused it.
 */
export async function pauseFeature(ctx: ServiceContext, name: string, reason: readonly FeatureProblem[]): Promise<boolean> {
  if (ctx.actor?.role !== 'system') throw forbidden({ key: 'common.errors.forbidden' }, 'Only core\'s own health check pauses a feature')
  if (!isOptionalFeature(name)) return false
  const paused = await ctx.db.transaction(async (tx) => {
    await advisoryLock(tx, 'features')
    const [row] = await tx.select().from(featureSwitches).where(eq(featureSwitches.name, name))
    if (row && (!row.enabled || row.pausedAt)) return false
    const values = { pausedAt: new Date(), pausedReason: [...reason] }
    await tx.insert(featureSwitches).values({ name, enabled: true, ...values })
      .onConflictDoUpdate({ target: featureSwitches.name, set: { ...values, updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: 'features.pause',
      targetType: 'feature',
      targetId: name,
      summary: `Paused the ${name} feature after repeated failures`,
      meta: { reason }
    })
    return true
  })
  if (paused) {
    await refreshFeatureSwitch(ctx.db)
    announce(ctx, 'features', 'paused')
  }
  return paused
}

/**
 * Resumes a paused feature: its background work and routes work again.
 * - Permission: `features.manage`. VALIDATION for a feature that cannot be paused; NOT_FOUND for a name no feature has.
 * - Audit `features.resume`; nothing is written, audited or announced for a feature that is not paused.
 * - Keeps when it resumed: the health round counts only what happens after (what failed before is not held against it
 *   again), and pauses it again if it keeps failing.
 */
export async function resumeFeature(ctx: ServiceContext, name: string): Promise<FeatureInfo[]> {
  assertCan(ctx.actor, 'features.manage')
  assertOptional(name)
  const resumed = await ctx.db.transaction(async (tx) => {
    await advisoryLock(tx, 'features')
    const [row] = await tx.select().from(featureSwitches).where(eq(featureSwitches.name, name))
    if (!row?.pausedAt) return false
    await tx.update(featureSwitches)
      .set({ pausedAt: null, pausedReason: null, resumedAt: new Date(), updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() })
      .where(eq(featureSwitches.name, name))
    await recordAudit(tx, ctx, {
      action: 'features.resume',
      targetType: 'feature',
      targetId: name,
      summary: `Resumed the ${name} feature`,
      meta: { pausedAt: row.pausedAt.toISOString(), reason: row.pausedReason ?? [] }
    })
    return true
  })
  if (resumed) {
    await refreshFeatureSwitch(ctx.db)
    announce(ctx, 'features', 'resumed')
  }
  return states(ctx.db)
}
