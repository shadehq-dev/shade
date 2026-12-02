import { eq } from 'drizzle-orm'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { advisoryLock } from '../../../kernel/db/index.ts'
import { isSwitchableModule, knownModules, switchableModules, setModuleSwitch } from '../../../kernel/module-switch.ts'
import { forbidden, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { SetModuleInput, type ModuleInfo, type ModuleProblem } from '../shared/module-switches.ts'
import { moduleSwitches } from './module-switches.sql.ts'

/*
 * Switching the switchable core modules on and off (decision 0003, point 20.5) and pausing and resuming them (point 6). The
 * `module_switches` table says which are off or paused; the module switch (kernel/module-switch.ts) enforces it in every
 * container: routes, schedules, queues, listeners of core events and plugins' calls into the module's capability. Rows
 * and tables of a module that is off or paused stay.
 *
 * Who pauses: only the worker's health round (`features/health/server/feature-health.ts`), as the system, on the
 * one worker that holds the schedule's lease. It calls `pauseModule`; an admin calls `resumeModule`. Nothing else
 * pauses, and a paused module stays paused until an admin resumes it (no flapping).
 */

/** What the table holds for a module: the health round reads it to count from the last resume and to know what is paused. */
export interface ModuleSwitchRow {
  name: string
  enabled: boolean
  pausedAt: Date | null
  pausedReason: ModuleProblem[]
  resumedAt: Date | null
}

/** Every stored row of a switchable module (the others are ignored, as the switch ignores them). */
export async function moduleSwitchRows(db: DbOrTx): Promise<ModuleSwitchRow[]> {
  return (await db.select().from(moduleSwitches)).filter(row => isSwitchableModule(row.name)).map(row => ({
    name: row.name,
    enabled: row.enabled,
    pausedAt: row.pausedAt,
    pausedReason: row.pausedReason ?? [],
    resumedAt: row.resumedAt
  }))
}

/** The switchable modules with their state, from Postgres. */
async function states(db: DbOrTx): Promise<ModuleInfo[]> {
  const rows = new Map((await moduleSwitchRows(db)).map(row => [row.name, row]))
  return switchableModules().map((name) => {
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
 * Reads which modules are off or paused and sets the module switch: at start, after each change, when another
 * container announces one (the `modules` message) and at the 60-second safety re-read (decision 0007 point 3). A row
 * for a module that cannot be switched off is ignored.
 */
export async function refreshModuleSwitch(db: DbOrTx): Promise<void> {
  const rows = await moduleSwitchRows(db)
  setModuleSwitch(rows.filter(row => !row.enabled).map(row => row.name), rows.filter(row => row.enabled && row.pausedAt).map(row => row.name))
}

/** The switchable modules and their state, for the Settings screen. Permission: `modules.manage`. */
export async function listModules(ctx: ServiceContext): Promise<ModuleInfo[]> {
  assertCan(ctx.actor, 'modules.manage')
  return states(ctx.db)
}

/** The names of the modules that are off, for the admin's switch (it hides their screens). Any signed-in user. */
export async function listOffModules(ctx: ServiceContext): Promise<string[]> {
  assertSignedIn(ctx.actor)
  return (await states(ctx.db)).filter(each => each.state === 'off').map(each => each.name)
}

/** Refuses a name that is no switchable module: NOT_FOUND for one no module has, VALIDATION for a required one. */
function assertSwitchable(name: string): void {
  if (isSwitchableModule(name)) return
  // Only a module with a switch can go off or be paused; any other name is an always-on module, a module whose switch is not built yet, or none at all.
  if (!knownModules().includes(name)) throw notFound({ key: 'settings.errors.noModule', params: { module: name } }, `There is no module "${name}"`)
  throw validation({ key: 'settings.errors.moduleRequired', params: { module: name } }, `"${name}" can't be switched off: SHADE needs it`)
}

/**
 * Switches a switchable module on or off.
 * - Permission: `modules.manage`. VALIDATION for a module that cannot be switched off (an always-on module such as the team, audit,
 *   settings, errors, privacy or content, or one whose switch is not built yet); NOT_FOUND for a name no module has.
 * - Audit `modules.enable` / `modules.disable`; nothing is written or audited when the state already is the asked one.
 * - Switching off clears a pause (off is the stronger choice). Switching on again starts fresh: it keeps when, as a
 *   resume does, so the health round counts only what fails from then on (what failed before, or the last run of a
 *   schedule that never ran while it was off, would pause it again at once).
 * - Then this container reads the switch again and the others hear it (`features` message).
 * - Its rows and tables stay.
 */
export async function setModule(ctx: ServiceContext, name: string, input: SetModuleInput): Promise<ModuleInfo[]> {
  assertCan(ctx.actor, 'modules.manage')
  const { enabled } = parseInput(SetModuleInput, input)
  assertSwitchable(name)
  const changed = await ctx.db.transaction(async (tx) => {
    // One switch at a time.
    await advisoryLock(tx, 'modules')
    const [row] = await tx.select().from(moduleSwitches).where(eq(moduleSwitches.name, name))
    if ((row?.enabled ?? true) === enabled) return false
    const values = { enabled, updatedBy: teamMemberIdOf(ctx), ...(enabled ? { resumedAt: new Date() } : { pausedAt: null, pausedReason: null }) }
    await tx.insert(moduleSwitches).values({ name, ...values })
      .onConflictDoUpdate({ target: moduleSwitches.name, set: { ...values, updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: enabled ? 'modules.enable' : 'modules.disable',
      targetType: 'module',
      targetId: name,
      summary: `Switched the ${name} module ${enabled ? 'on' : 'off'}`
    })
    return true
  })
  if (changed) {
    await refreshModuleSwitch(ctx.db)
    announce(ctx, 'modules', enabled ? 'enabled' : 'disabled')
  }
  return states(ctx.db)
}

/**
 * Pauses a switchable module that keeps failing (decision 0003, point 20.6): called by the worker's health round as the
 * system, never by a person or a plugin (FORBIDDEN for any other actor). `reason` is what it measured. Does nothing
 * for a module that is off, already paused or required. Audited (`modules.pause`, by the system); then this container
 * reads the switch again and the others hear it. Returns whether it paused it.
 */
export async function pauseModule(ctx: ServiceContext, name: string, reason: readonly ModuleProblem[]): Promise<boolean> {
  if (ctx.actor?.role !== 'system') throw forbidden({ key: 'common.errors.forbidden' }, 'Only core\'s own health check pauses a module')
  if (!isSwitchableModule(name)) return false
  const paused = await ctx.db.transaction(async (tx) => {
    await advisoryLock(tx, 'modules')
    const [row] = await tx.select().from(moduleSwitches).where(eq(moduleSwitches.name, name))
    if (row && (!row.enabled || row.pausedAt)) return false
    const values = { pausedAt: new Date(), pausedReason: [...reason] }
    await tx.insert(moduleSwitches).values({ name, enabled: true, ...values })
      .onConflictDoUpdate({ target: moduleSwitches.name, set: { ...values, updatedAt: new Date() } })
    await recordAudit(tx, ctx, {
      action: 'modules.pause',
      targetType: 'module',
      targetId: name,
      summary: `Paused the ${name} module after repeated failures`,
      meta: { reason }
    })
    return true
  })
  if (paused) {
    await refreshModuleSwitch(ctx.db)
    announce(ctx, 'modules', 'paused')
  }
  return paused
}

/**
 * Resumes a paused module: its background work and routes work again.
 * - Permission: `modules.manage`. VALIDATION for a module that cannot be paused; NOT_FOUND for a name no module has.
 * - Audit `modules.resume`; nothing is written, audited or announced for a module that is not paused.
 * - Keeps when it resumed: the health round counts only what happens after (what failed before is not held against it
 *   again), and pauses it again if it keeps failing.
 */
export async function resumeModule(ctx: ServiceContext, name: string): Promise<ModuleInfo[]> {
  assertCan(ctx.actor, 'modules.manage')
  assertSwitchable(name)
  const resumed = await ctx.db.transaction(async (tx) => {
    await advisoryLock(tx, 'modules')
    const [row] = await tx.select().from(moduleSwitches).where(eq(moduleSwitches.name, name))
    if (!row?.pausedAt) return false
    await tx.update(moduleSwitches)
      .set({ pausedAt: null, pausedReason: null, resumedAt: new Date(), updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() })
      .where(eq(moduleSwitches.name, name))
    await recordAudit(tx, ctx, {
      action: 'modules.resume',
      targetType: 'module',
      targetId: name,
      summary: `Resumed the ${name} module`,
      meta: { pausedAt: row.pausedAt.toISOString(), reason: row.pausedReason ?? [] }
    })
    return true
  })
  if (resumed) {
    await refreshModuleSwitch(ctx.db)
    announce(ctx, 'modules', 'resumed')
  }
  return states(ctx.db)
}
