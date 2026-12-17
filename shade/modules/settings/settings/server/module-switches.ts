import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { isSwitchableModule, knownModules, switchableModules } from '../../../../kernel/module-switch.ts'
import { lockModuleSwitch, moduleSwitchRow, moduleSwitchRows, refreshModuleSwitch, switchOffGuardsOf, writeModuleSwitch } from '../../../../kernel/modules/module-switches.ts'
import { installedModulesRequiring } from '../../../../kernel/modules/switch.ts'
import { conflict, notFound, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan, assertSignedIn } from '../../../../kernel/permissions.ts'
import { SetModuleInput, type ModuleInfo } from '../shared/module-switches.ts'
import { inTransaction, withDb } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * The Settings screen's side of the module switch (decision 0003, point 20.5): an admin lists the switchable core
 * modules, switches one on or off, and resumes one SHADE paused (point 6). The `module_switches` table and its reads and
 * writes are the kernel's (`kernel/modules/module-switches.ts`, decision 0019 point 1.1), and so is pausing (its fault
 * boundary); this part checks the permission and records the audit entry. Rows and tables of a module that is off or
 * paused stay.
 */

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

/** The switchable modules and their state, for the Settings screen. Permission: `modules.manage`. */
export async function listModules(ctx: ServiceContext): Promise<ModuleInfo[]> {
  assertCan(ctx.actor, 'modules.manage')
  return states(db(ctx))
}

/** The names of the modules that are off, for the admin's switch (it hides their screens). Any signed-in user. */
export async function listOffModules(ctx: ServiceContext): Promise<string[]> {
  assertSignedIn(ctx.actor)
  return (await states(db(ctx))).filter(each => each.state === 'off').map(each => each.name)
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
 * - Off is refused (CONFLICT) while an installed module that is on requires this one (decision 0019 point 15.4), or while one of
 *   the module's own switch-off guards refuses (business: fiscal records within their retention period, saying until when).
 * - Audit `modules.enable` / `modules.disable`; nothing is written or audited when the state already is the asked one.
 * - Switching off clears a pause (off is the stronger choice). Switching on again starts fresh: it keeps when, as a
 *   resume does, so the fault boundary counts only what fails from then on (what failed before, or the last run of a
 *   schedule that never ran while it was off, would pause it again at once).
 * - Then this container reads the switch again and the others hear it (`modules` message).
 * - Its rows and tables stay.
 */
export async function setModule(ctx: ServiceContext, name: string, input: SetModuleInput): Promise<ModuleInfo[]> {
  assertCan(ctx.actor, 'modules.manage')
  const { enabled } = parseInput(SetModuleInput, input)
  assertSwitchable(name)
  const changed = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // One switch at a time.
    await lockModuleSwitch(tx)
    const row = await moduleSwitchRow(tx, name)
    if ((row?.enabled ?? true) === enabled) return false
    if (!enabled) {
      // Off is refused while an installed module that is on requires this one (decision 0019 point 15.4), and while
      // one of the module's own switch-off guards refuses (business: fiscal records within their retention period).
      // Checked again under the switch's lock, so nothing that came in since blocks unseen.
      const dependents = installedModulesRequiring(name)
      if (dependents.length) throw conflict({ key: 'settings.errors.neededBy', params: { module: name, modules: dependents.map(other => `"${other}"`).join(', ') } }, `${dependents.map(other => `"${other}"`).join(', ')} need "${name}": switch them off first`)
      const refusals = await switchOffGuardsOf(withDb(ctx, tx), name)
      if (refusals.length) throw conflict(refusals[0]!, `${refusals[0]!.key} (${JSON.stringify(refusals[0]!.params ?? {})})`)
    }
    await writeModuleSwitch(tx, name, { enabled, updatedBy: teamMemberIdOf(ctx), ...(enabled ? { resumedAt: new Date() } : { pausedAt: null, pausedReason: null }) })
    await recordAudit(inTx, ctx, {
      action: enabled ? 'modules.enable' : 'modules.disable',
      targetType: 'module',
      targetId: name,
      summary: `Switched the ${name} module ${enabled ? 'on' : 'off'}`
    })
    return true
  })
  if (changed) {
    await refreshModuleSwitch(db(ctx))
    announce(ctx, 'modules', enabled ? 'enabled' : 'disabled')
  }
  return states(db(ctx))
}

/**
 * Resumes a paused module: its background work and routes work again.
 * - Permission: `modules.manage`. VALIDATION for a module that cannot be paused; NOT_FOUND for a name no module has.
 * - Audit `modules.resume`; nothing is written, audited or announced for a module that is not paused.
 * - Keeps when it resumed: the fault boundary counts only what happens after (what failed before is not held against it
 *   again), and pauses it again if it keeps failing.
 */
export async function resumeModule(ctx: ServiceContext, name: string): Promise<ModuleInfo[]> {
  assertCan(ctx.actor, 'modules.manage')
  assertSwitchable(name)
  const resumed = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await lockModuleSwitch(tx)
    const row = await moduleSwitchRow(tx, name)
    if (!row?.pausedAt) return false
    await writeModuleSwitch(tx, name, { pausedAt: null, pausedReason: null, resumedAt: new Date(), updatedBy: teamMemberIdOf(ctx) })
    await recordAudit(inTx, ctx, {
      action: 'modules.resume',
      targetType: 'module',
      targetId: name,
      summary: `Resumed the ${name} module`,
      meta: { pausedAt: row.pausedAt.toISOString(), reason: row.pausedReason }
    })
    return true
  })
  if (resumed) {
    await refreshModuleSwitch(db(ctx))
    announce(ctx, 'modules', 'resumed')
  }
  return states(db(ctx))
}
