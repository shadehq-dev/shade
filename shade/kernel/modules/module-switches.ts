import { eq } from 'drizzle-orm'
import { inTransaction, type ServiceContext } from '../context.ts'
import { announce } from '../coordination/follow.ts'
import { advisoryLock, type DbOrTx } from '../db/index.ts'
import { forbidden } from '../errors.ts'
import { recordAudit } from '../events/audit.ts'
import { log } from '../log.ts'
import { isSwitchableModule, knownModules, setModuleSwitch, type ModuleProblem } from '../module-switch.ts'
import { moduleSwitches } from './module-switches.sql.ts'
import { kernelData } from '../data/module-data.ts'

/*
 * The module switch's stored side (decision 0003, points 20.5 and 20.6; decision 0019 point 1.1): the `module_switches`
 * table says which switchable modules are off or paused, and the in-memory switch (`kernel/module-switch.ts`) enforces it
 * in every container. The Settings screen and an admin's switch and resume, with their permission checks and audit
 * entries, are the settings part's (`modules/settings/settings/server/module-switches.ts`); they write through the helpers here.
 *
 * Who pauses: only the kernel's fault boundary (`fault-boundary.ts`), as the system, on the one worker that holds the
 * schedule's lease. It calls `pauseModule`; an admin resumes. Nothing else pauses, and a paused module stays paused until
 * an admin resumes it (no flapping). A pause is audited through the kernel's `recordAudit`, which the audit module hears
 * on the bus in the same transaction (decision 0019 point 9).
 */

/** What the table holds for a module: the fault boundary reads it to count from the last resume and to know what is paused. */
export interface ModuleSwitchRow {
  name: string
  enabled: boolean
  pausedAt: Date | null
  pausedReason: ModuleProblem[]
  resumedAt: Date | null
}

const rowOf = (row: typeof moduleSwitches.$inferSelect): ModuleSwitchRow => ({
  name: row.name,
  enabled: row.enabled,
  pausedAt: row.pausedAt,
  pausedReason: row.pausedReason ?? [],
  resumedAt: row.resumedAt
})

/**
 * Every stored row of a switchable module. A row of an always-on module, or of a module whose switch is not built yet,
 * is ignored, as the switch ignores it. A row whose name no module in `shade/exports/modules.ts` has (a module renamed
 * without its rows) is refused at start (`unknown: 'refuse'`: it throws, so an instance does not start with a switch it
 * cannot place). Everywhere else it is skipped with a warning naming it: during an update without a gap the old
 * containers run beside the new release's rows (decision 0004 point 13.5), and must keep serving.
 */
export async function moduleSwitchRows(db: DbOrTx, options: { unknown?: 'refuse' | 'skip' } = {}): Promise<ModuleSwitchRow[]> {
  db = kernelData.db({ db })
  const rows = await db.select().from(moduleSwitches)
  const known = new Set(knownModules())
  const unknown = rows.filter(row => !known.has(row.name)).map(row => row.name)
  if (unknown.length) {
    const names = unknown.map(name => `"${name}"`).join(', ')
    if (options.unknown === 'refuse') throw new Error(`The module switch has rows for ${names}, which no module in shade/exports/modules.ts has: rename or remove them in a migration`)
    log.warn(`the module switch skipped its rows for ${names}, which no module of this release has`, { modules: unknown })
  }
  return rows.filter(row => isSwitchableModule(row.name)).map(rowOf)
}

/**
 * Reads which modules are off or paused and sets the module switch: at start (before anything is served, `atStart`,
 * which refuses a row of an unknown module), after each change, when another container announces one (the `modules`
 * message), at the 60-second safety re-read and after Redis comes back (decision 0007 point 3), which skip such a row
 * with a warning (`moduleSwitchRows`).
 */
export async function refreshModuleSwitch(db: DbOrTx, options: { atStart?: boolean } = {}): Promise<void> {
  db = kernelData.db({ db })
  const rows = await moduleSwitchRows(db, { unknown: options.atStart ? 'refuse' : 'skip' })
  setModuleSwitch(rows.filter(row => !row.enabled).map(row => row.name), rows.filter(row => row.enabled && row.pausedAt).map(row => row.name))
}

/** Takes the switch's lock in the caller's transaction: one switch, pause or resume at a time. */
export async function lockModuleSwitch(tx: DbOrTx): Promise<void> {
  tx = kernelData.db({ db: tx })
  await advisoryLock(tx, 'modules')
}

/** The stored row of one module, in the caller's transaction (after `lockModuleSwitch`); null when it has none (on). */
export async function moduleSwitchRow(tx: DbOrTx, name: string): Promise<ModuleSwitchRow | null> {
  tx = kernelData.db({ db: tx })
  const [row] = await tx.select().from(moduleSwitches).where(eq(moduleSwitches.name, name))
  return row ? rowOf(row) : null
}

/** What a write may change of a module's row. */
export interface ModuleSwitchWrite {
  enabled?: boolean
  pausedAt?: Date | null
  pausedReason?: ModuleProblem[] | null
  resumedAt?: Date | null
  updatedBy?: string | null
}

/** Writes a module's row in the caller's transaction, creating it when it has none. The caller checks and audits. */
export async function writeModuleSwitch(tx: DbOrTx, name: string, values: ModuleSwitchWrite): Promise<void> {
  tx = kernelData.db({ db: tx })
  await tx.insert(moduleSwitches).values({ name, ...values })
    .onConflictDoUpdate({ target: moduleSwitches.name, set: { ...values, updatedAt: new Date() } })
}

/**
 * Why a built-in module's switch-off is refused right now (decision 0019 point 15.4): a refusal from one of its
 * registered guards, as a translation key with its params. `business` refuses while it holds fiscal records within
 * their retention period; it is the first built-in user of this generic hook — the switch itself knows no module.
 */
export interface SwitchOffRefusal {
  key: string
  params?: Record<string, string>
}

/** A module's switch-off guard: a refusal while it returns one, none while it returns null. */
export type SwitchOffGuard = (ctx: ServiceContext) => Promise<SwitchOffRefusal | null>

const switchOffGuards = new Map<string, SwitchOffGuard[]>()

/** Registers a switch-off guard for a built-in module; called at import, like a part's other registrations. */
export function registerSwitchOffGuard(module: string, guard: SwitchOffGuard): void {
  switchOffGuards.set(module, [...(switchOffGuards.get(module) ?? []), guard])
}

/** Runs a module's switch-off guards; one that throws refuses the switch-off too (fail closed). */
export async function switchOffGuardsOf(ctx: ServiceContext, name: string): Promise<SwitchOffRefusal[]> {
  const out: SwitchOffRefusal[] = []
  for (const guard of switchOffGuards.get(name) ?? []) {
    try {
      const refusal = await guard(ctx)
      if (refusal) out.push(refusal)
    } catch (error) {
      log.error(`the ${name} module's switch-off guard failed`, { error })
      out.push({ key: 'settings.errors.guardFailed', params: { module: name } })
    }
  }
  return out
}

/**
 * Switches a built-in module on in the caller's transaction (the install cascade, decision 0019 point 15.4: enabling
 * also switches on what a module requires). Row only: the caller audits and, after the commit, refreshes the switch.
 */
export async function enableModuleSwitchInTransaction(tx: DbOrTx, name: string, updatedBy: string | null): Promise<void> {
  await writeModuleSwitch(tx, name, { enabled: true, pausedAt: null, pausedReason: null, resumedAt: new Date(), updatedBy })
}

/**
 * Pauses a switchable module that keeps failing (decision 0003, point 20.6): called by the fault boundary as the system,
 * never by a person or a module (FORBIDDEN for any other actor). `reason` is what it measured. Does nothing for a module
 * that is off, already paused or required. Audited (`modules.pause`, by the system) in the same transaction, through the
 * kernel's `recordAudit`, whose audit record the audit module hears on the bus in that transaction; without the audit
 * module loaded the record is refused, so a pause is never unaudited. Then this container reads the switch again and
 * the others hear it (`modules`). Returns whether it paused it.
 */
export async function pauseModule(ctx: ServiceContext, name: string, reason: readonly ModuleProblem[]): Promise<boolean> {
  if (ctx.actor?.role !== 'system') throw forbidden({ key: 'common.errors.forbidden' }, 'Only core\'s own health check pauses a module')
  if (!isSwitchableModule(name)) return false
  const paused = await inTransaction(ctx, async (inTx) => {
    const tx = kernelData.db(inTx)
    await lockModuleSwitch(tx)
    const row = await moduleSwitchRow(tx, name)
    if (row && (!row.enabled || row.pausedAt)) return false
    await writeModuleSwitch(tx, name, { enabled: true, pausedAt: new Date(), pausedReason: [...reason] })
    await recordAudit({ db: tx }, ctx, {
      action: 'modules.pause',
      targetType: 'module',
      targetId: name,
      summary: `Paused the ${name} module after repeated failures`,
      meta: { reason }
    })
    return true
  })
  if (paused) {
    await refreshModuleSwitch(kernelData.db(ctx))
    announce(ctx, 'modules', 'paused')
  }
  return paused
}
