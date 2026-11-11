import { eq } from 'drizzle-orm'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { advisoryLock } from '../../../kernel/db/index.ts'
import { isOptionalFeature, knownFeatures, optionalFeatures, setFeatureSwitch } from '../../../kernel/features.ts'
import { notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { SetFeatureInput, type FeatureInfo } from '../shared/features.ts'
import { featureSwitches } from './features.sql.ts'

/*
 * Switching optional core features on and off (decision 0032, point 5). The `feature_switches` table says which are off;
 * the feature switch (kernel/features.ts) enforces it in every container: routes, schedules, queues, listeners of core
 * events and plugins' calls into the feature's capability. Rows and tables of a feature that is off stay.
 */

/** The optional features with their state, from Postgres. */
async function states(db: DbOrTx): Promise<FeatureInfo[]> {
  const off = new Set((await db.select().from(featureSwitches)).filter(row => !row.enabled).map(row => row.name))
  return optionalFeatures().map(name => ({ name, enabled: !off.has(name) }))
}

/**
 * Reads which features are off and sets the feature switch: at start, after each change, when another container
 * announces one (the `features` message) and at the 60-second safety re-read (decision 0003 point 3). A row for a feature
 * that cannot be switched off is ignored.
 */
export async function refreshFeatureSwitch(db: DbOrTx): Promise<void> {
  const rows = await db.select().from(featureSwitches)
  setFeatureSwitch(rows.filter(row => !row.enabled && isOptionalFeature(row.name)).map(row => row.name))
}

/** The optional features and whether each is on, for the Settings screen. Permission: `features.manage`. */
export async function listFeatures(ctx: ServiceContext): Promise<FeatureInfo[]> {
  assertCan(ctx.actor, 'features.manage')
  return states(ctx.db)
}

/** The names of the features that are off, for the admin's switch (it hides their screens). Any signed-in user. */
export async function listOffFeatures(ctx: ServiceContext): Promise<string[]> {
  assertSignedIn(ctx.actor)
  return (await states(ctx.db)).filter(feature => !feature.enabled).map(feature => feature.name)
}

/**
 * Switches an optional feature on or off.
 * - Permission: `features.manage`. VALIDATION for a feature that cannot be switched off (the kernel, the team, audit,
 *   settings, errors, privacy, retention, entries, publishing…); NOT_FOUND for a name no feature has.
 * - Audit `features.enable` / `features.disable`; nothing is written or audited when the state already is the asked one.
 * - Then this container reads the switch again and the others hear it (`features` message).
 * - Its rows and tables stay.
 */
export async function setFeature(ctx: ServiceContext, name: string, input: SetFeatureInput): Promise<FeatureInfo[]> {
  assertCan(ctx.actor, 'features.manage')
  const { enabled } = parseInput(SetFeatureInput, input)
  if (!isOptionalFeature(name)) {
    // Only the features the decision names can go off; any other name is either a required part or none at all.
    if (!knownFeatures().includes(name)) throw notFound({ key: 'settings.errors.noFeature', params: { feature: name } }, `There is no feature "${name}"`)
    throw validation({ key: 'settings.errors.featureRequired', params: { feature: name } }, `"${name}" can't be switched off: SHADE needs it`)
  }
  const changed = await ctx.db.transaction(async (tx) => {
    // One switch at a time.
    await advisoryLock(tx, 'features')
    const [row] = await tx.select().from(featureSwitches).where(eq(featureSwitches.name, name))
    if ((row?.enabled ?? true) === enabled) return false
    await tx.insert(featureSwitches).values({ name, enabled, updatedBy: teamMemberIdOf(ctx) })
      .onConflictDoUpdate({ target: featureSwitches.name, set: { enabled, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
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
