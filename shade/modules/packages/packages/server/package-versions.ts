import { eq } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { advisoryLock, type Database, type DbOrTx } from '../../../../kernel/db/index.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { conflict, isShadeError, notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { compareVersions, satisfiesVersion } from '../../../../kernel/modules/compat.ts'
import { appliedStamps, moduleMigrationsTable, type JournalEntry } from '../../../../kernel/upgrades/migrations.ts'
import { SHADE_VERSION } from '../../../../kernel/version.ts'
import { moduleDataMigrationsRunSince } from '../../../../kernel/upgrades/data-migration-runner.ts'
import { PackageConsentInput, SwitchKeptPackageInput } from '../shared/capabilities.ts'
import { packageCapabilities, ModulePackageFile, type InstalledModulePackage, type KeptPackageSwitch, type KeptModulePackage, type ModulePackageLeftOut } from '../shared/packages.ts'
import { agreedOptional, capabilityConsent, forgetCapabilityStates, optionalOn, recordCapabilityStates } from './capabilities.ts'
import { moduleCapabilities } from './capabilities.sql.ts'
import { approvalsForTrust, checkConsent, checkedPackage, detailOf, keepReplaced, listInstalledPackages, requirementsOf, summaryOf } from './packages.ts'
import { resolvePackage } from './file-store.ts'
import { modulePackages, modulePreviousPackages, moduleStagedPackages } from './packages.sql.ts'
import type { TrustedModuleKey } from './signatures.ts'
import type { ReleaseKey } from '../../../../kernel/modules/release-keys.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * A module's other versions (decision 0004 point 6, batch UP2): one staged for a later SHADE, switched in at that SHADE's
 * start, and one kept from before the last update or switch, to switch back to while the data still fits. Both are
 * server packages of `packages.ts`, stored apart until they become the installed one.
 */

/** What the trust checks read besides the package: the trusted keys and whether approvals are on (decision 0011). */
export interface PackageTrustSettings {
  trustedKeys: readonly TrustedModuleKey[]
  /** The release keys of the image (decision 0019 point 6.1). */
  releaseKeys?: readonly ReleaseKey[]
  /** The revocations in force (decision 0019 points 6.4 and 6.5, batch RS6b): revoked key fingerprints and package hashes. */
  revocations?: { keys: readonly string[], packages: readonly string[] }
  approvalsOn: boolean
}

// ---------------------------------------------------------------------------------------------------------------------
// Staged packages

/** The staged packages that fit the running SHADE: those the next start switches in. */
export async function stagedToSwitchIn(ctx: DataContext): Promise<{ name: string, version: string }[]> {
  const rows = await db(ctx).select({ name: moduleStagedPackages.name, version: moduleStagedPackages.version, package: moduleStagedPackages.package }).from(moduleStagedPackages).orderBy(moduleStagedPackages.name)
  return rows.filter(row => fitsRunning(row.package)).map(({ name, version }) => ({ name, version }))
}

const fitsRunning = (stored: Record<string, unknown>) => typeof stored.shade === 'string' && satisfiesVersion(SHADE_VERSION, stored.shade)

/**
 * Switches in every staged package that fits the running SHADE (batch UP2), on the container that migrates, before the
 * modules load and migrate (`upgradeInOrder`): the installed version is kept to switch back to, the staged one becomes
 * the installed one with the capability states recorded from what was agreed to when it was staged. The start then
 * checks it as any installed package (its trust, its modules, what it requires) and leaves it out saying why. A staged
 * package whose consent no longer holds is dropped, with the reason, and the installed version stays. Answers what
 * switched in and what was dropped. Infrastructure, with no actor or permission check: the upgrade history's row for
 * this start names the new versions.
 */
export async function switchInStagedPackages(ctx: ServiceContext): Promise<{ switched: { name: string, from: string, to: string }[], dropped: { name: string, version: string, problem: string }[] }> {
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await advisoryLock(tx, 'module-packages')
    const switched: { name: string, from: string, to: string }[] = []
    const dropped: { name: string, version: string, problem: string }[] = []
    for (const row of await tx.select().from(moduleStagedPackages).orderBy(moduleStagedPackages.name)) {
      if (!fitsRunning(row.package)) continue
      await tx.delete(moduleStagedPackages).where(eq(moduleStagedPackages.name, row.name))
      const [installed] = await tx.select().from(modulePackages).where(eq(modulePackages.name, row.name))
      const parsed = ModulePackageFile.safeParse(row.package)
      if (!installed || !parsed.success) {
        dropped.push({ name: row.name, version: row.version, problem: installed ? 'the stored file is not a package this SHADE reads' : 'its plugin is no longer installed' })
        continue
      }
      // What was agreed to when it was staged, against the version installed then: still the installed one (installing,
      // switching and removing drop a staged package), so it holds unless a capability's trust changed meanwhile.
      const consent = capabilityConsent({ plugin: row.name, version: row.version, trust: 'trusted', resolved: packageCapabilities(parsed.data), installed: packageCapabilities(installed.package), on: await optionalOn(tx, row.name) })
      let on
      try {
        on = agreedOptional(consent, parseInput(PackageConsentInput, row.accepted).capabilities)
      } catch (error) {
        if (!isShadeError(error)) throw error
        dropped.push({ name: row.name, version: row.version, problem: detailOf(error) })
        continue
      }
      await keepReplaced(tx, row.name, row.version)
      const values = { version: row.version, package: row.package, signedBy: row.signedBy, approvalId: null, installedBy: row.stagedBy, updatedAt: new Date() }
      await tx.update(modulePackages).set(values).where(eq(modulePackages.name, row.name))
      await recordCapabilityStates(tx, row.stagedBy, row.name, consent, packageCapabilities(parsed.data), on)
      switched.push({ name: row.name, from: installed.version, to: row.version })
    }
    return { switched, dropped }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// The kept version

/** The migrations a package carries: its drizzle journal (`<migrationsFolder>/meta/_journal.json`), or none. */
export function packageJournal(files: Record<string, Buffer>): JournalEntry[] {
  const path = Object.keys(files).find(name => name === 'meta/_journal.json' || name.endsWith('/meta/_journal.json'))
  if (!path) return []
  try {
    const journal = JSON.parse(files[path]!.toString('utf8')) as { entries?: { tag?: unknown, when?: unknown }[] }
    return (journal.entries ?? []).flatMap(entry => typeof entry.tag === 'string' && typeof entry.when === 'number' ? [{ tag: entry.tag, when: entry.when }] : [])
  } catch {
    return []
  }
}

type PreviousRow = typeof modulePreviousPackages.$inferSelect
type InstalledRow = typeof modulePackages.$inferSelect

/**
 * Why a module can't switch to its kept version now, or null when it can (decision 0004 point 6, the rule for going back
 * one version; the same going forward again):
 * (a) the kept package still checks out as at start: signed by a trusted key or its approval still held, made for the
 *     running SHADE, importing only what it shares, and what it requires and what requires it fit;
 * (b) the database holds no schema migration of the module that the kept package doesn't carry: the installed version
 *     changed no tables the kept one doesn't know;
 * (c) no data migration of the module ran since the installed version was: it reshaped no stored data.
 */
async function keptProblem(db: Database, kept: PreviousRow, installed: InstalledRow, settings: PackageTrustSettings): Promise<string | null> {
  const checked = checkedPackage(kept.package, settings.trustedKeys, { approvals: await approvalsForTrust(db), approvalsOn: settings.approvalsOn }, kept.approvalId, { releaseKeys: settings.releaseKeys ?? [], revocations: settings.revocations })
  if ('error' in checked) return detailOf(checked.error)
  try {
    await requirementsOf(db, checked.pkg)
  } catch (error) {
    if (!isShadeError(error)) throw error
    return detailOf(error)
  }
  const keptResolved = await resolvePackage(db, checked.pkg)
  const carried = new Set(packageJournal(keptResolved.files).map(entry => entry.when))
  const unknown = [...await appliedStamps(db, moduleMigrationsTable(kept.name))].filter(stamp => !carried.has(stamp))
  if (unknown.length) return `${installed.version} changed the module's tables in ${unknown.length === 1 ? 'a migration' : `${unknown.length} migrations`} ${kept.version} doesn't have`
  const ran = await moduleDataMigrationsRunSince(db, kept.name, installed.updatedAt)
  if (ran.length) return `${installed.version} reshaped stored data since it was installed (${ran.join(', ')})`
  return null
}

const directionOf = (kept: string, installed: string): KeptModulePackage['direction'] => compareVersions(kept, installed) < 0 ? 'back' : 'forward'

/** Each installed module's kept version, by name, with why it can't be switched to now (`keptProblem`). No permission check: the caller's. */
async function keptPackages(db: Database, settings: PackageTrustSettings): Promise<Map<string, KeptModulePackage>> {
  const kept = new Map<string, KeptModulePackage>()
  const installed = new Map((await db.select().from(modulePackages)).map(row => [row.name, row]))
  for (const row of await db.select().from(modulePreviousPackages).orderBy(modulePreviousPackages.name)) {
    const current = installed.get(row.name)
    if (!current) continue
    kept.set(row.name, { version: row.version, direction: directionOf(row.version, current.version), problem: await keptProblem(db, row, current, settings) })
  }
  return kept
}

/** The staged packages, by name: their version and the SHADE versions they wait for. No permission check: the caller's. */
async function stagedPackages(db: DbOrTx): Promise<Map<string, { version: string, shade: string }>> {
  const rows = await db.select({ name: moduleStagedPackages.name, version: moduleStagedPackages.version, package: moduleStagedPackages.package }).from(moduleStagedPackages)
  return new Map(rows.map(row => [row.name, { version: row.version, shade: typeof row.package.shade === 'string' ? row.package.shade : '' }]))
}

/**
 * The server packages for the Modules screen (`listInstalledPackages`), each with the version staged for a later SHADE
 * and the version kept to switch to, with why it can't be now. Permission: `packages.read`. `settings` defaults to the
 * context's trusted keys with approvals off.
 */
export async function listModulePackages(ctx: ServiceContext, loaded: Readonly<Record<string, string>>, leftOut: Readonly<Record<string, ModulePackageLeftOut>> = {}, settings?: PackageTrustSettings): Promise<{ packages: InstalledModulePackage[], restartPending: boolean }> {
  const listed = await listInstalledPackages(ctx, loaded, leftOut)
  const [staged, kept] = await Promise.all([stagedPackages(db(ctx)), keptPackages(db(ctx), settings ?? { trustedKeys: ctx.trustedModuleKeys ?? [], releaseKeys: ctx.releaseKeys ?? [], approvalsOn: false })])
  return { ...listed, packages: listed.packages.map(item => ({ ...item, staged: staged.get(item.name) ?? null, kept: kept.get(item.name) ?? null })) }
}

/** Whether `kept` holds a state for exactly the capabilities `pkg` declares: then they are restored as they were. */
function restoresExactly(kept: PreviousRow, pkg: ModulePackageFile): boolean {
  const declared = Object.keys(packageCapabilities(pkg)).sort()
  const held = kept.capabilities.map(state => state.capability).sort()
  return declared.length === held.length && declared.every((name, at) => name === held[at])
}

async function rowsOf(db: DbOrTx, name: string): Promise<{ kept: PreviousRow, installed: InstalledRow }> {
  const [kept] = await db.select().from(modulePreviousPackages).where(eq(modulePreviousPackages.name, name))
  const [installed] = await db.select().from(modulePackages).where(eq(modulePackages.name, name))
  if (!kept || !installed) throw notFound({ key: 'packages.errors.keptNotFound' }, 'No kept version of this module')
  return { kept, installed }
}

/**
 * What switching `name` to its kept version means, for its dialog: the direction, why it can't now, and whether its
 * capability states are restored as they were or the consent screen is shown (`summary`). Permission: `packages.manage`.
 * NOT_FOUND without a kept version.
 */
export async function keptPackageSwitch(ctx: ServiceContext, name: string, settings: PackageTrustSettings): Promise<KeptPackageSwitch> {
  assertCan(ctx.actor, 'packages.manage')
  const { kept, installed } = await rowsOf(db(ctx), name)
  const problem = await keptProblem(db(ctx), kept, installed, settings)
  const pkg = ModulePackageFile.safeParse(kept.package)
  const restores = pkg.success && restoresExactly(kept, pkg.data)
  const summary = !problem && !restores && pkg.success ? await summaryOf(db(ctx), pkg.data, kept.signedBy) : null
  return { name, version: kept.version, direction: directionOf(kept.version, installed.version), problem, restores, summary }
}

/**
 * Switches a module to its kept version (batch UP2): back to the version an update replaced, or forward again to the
 * one a switch back replaced. It runs after the next restart, which runs the start's checks on it again.
 * - Permission: `packages.manage`; a kept approved package needs no new approval while its approval still holds.
 * - CONFLICT, saying why, while the rule refuses it (`keptProblem`, decision 0004 point 6).
 * - Its capability states are restored as they were when it was replaced; when they can't be (it declares capabilities
 *   it held no state for), `input.accepted` must agree to it as an update's consent screen asks (VALIDATION otherwise).
 * - The installed version becomes the kept one, and a staged package of the module goes (it was consented to against
 *   the version replaced).
 * - Audit `packages.switch-version`, with both versions, the direction and how the states were set.
 */
export async function switchToKeptPackage(ctx: ServiceContext, name: string, input: SwitchKeptPackageInput, settings: PackageTrustSettings): Promise<KeptPackageSwitch> {
  assertCan(ctx.actor, 'packages.manage')
  const { accepted } = parseInput(SwitchKeptPackageInput, input)
  const before = await rowsOf(db(ctx), name)
  const problem = await keptProblem(db(ctx), before.kept, before.installed, settings)
  if (problem) throw conflict({ key: 'packages.errors.keptRefused', params: { plugin: name, version: before.kept.version, problem } }, `The ${name} module can't switch to ${before.kept.version}: ${problem}`)
  const pkg = ModulePackageFile.parse(before.kept.package)
  const direction = directionOf(before.kept.version, before.installed.version)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await advisoryLock(tx, 'module-packages')
    // What was checked is still what is stored: another switch or an update meanwhile is refused, to be looked at again.
    const { kept, installed } = await rowsOf(tx, name)
    if (kept.version !== before.kept.version || installed.version !== before.installed.version || installed.updatedAt.getTime() !== before.installed.updatedAt.getTime()) {
      throw conflict({ key: 'packages.errors.keptChanged' }, 'The module changed meanwhile: look at it again')
    }
    const restores = restoresExactly(kept, pkg)
    // Without the states as they were, the consent screen's answer, checked against the installed version.
    const consented = restores ? null : await checkConsent(tx, pkg, kept.signedBy, parseInput(PackageConsentInput, accepted ?? {}))
    await keepReplaced(tx, name, kept.version)
    await tx.delete(moduleStagedPackages).where(eq(moduleStagedPackages.name, name))
    await tx.update(modulePackages)
      .set({ version: kept.version, package: kept.package, signedBy: kept.signedBy, approvalId: kept.approvalId, installedBy: teamMemberIdOf(ctx), updatedAt: new Date() })
      .where(eq(modulePackages.name, name))
    if (consented) {
      await recordCapabilityStates(tx, teamMemberIdOf(ctx), name, consented.summary.consent, consented.summary.capabilities, consented.on)
    } else {
      await tx.delete(moduleCapabilities).where(eq(moduleCapabilities.module, name))
      if (kept.capabilities.length) {
        await tx.insert(moduleCapabilities).values(kept.capabilities.map(state => ({ module: name, capability: state.capability, state: state.state, reason: state.reason, params: state.params, agreedBy: state.agreedBy, agreedAt: new Date(state.agreedAt) })))
      }
    }
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.switch-version',
      targetType: 'package',
      targetId: name,
      summary: `Switched the ${name} package ${direction} from ${installed.version} to ${kept.version}`,
      meta: { from: installed.version, to: kept.version, direction, states: restores ? 'restored' : 'consented' }
    })
    forgetCapabilityStates(ctx)
    return { name, version: kept.version, direction, problem: null, restores, summary: consented?.summary ?? null }
  })
}
