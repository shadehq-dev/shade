import { advisoryLock } from '../../../../kernel/db/index.ts'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { desc, eq, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { announce } from '../../../../kernel/coordination/follow.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, forbidden, fromZodError, INVALID_INPUT, isShadeError, notFound, parseInput, validation, type ShadeError } from '../../../../kernel/errors.ts'
import { assertCan, assertSignedIn, can } from '../../../../kernel/permissions.ts'
import { capabilitiesBeyond, derivedCapabilities, describeCapabilities, hasCapabilities, type CapabilityName, type ResolvedCapabilities } from '../../../../kernel/modules/capabilities/index.ts'
import { onlyLaterThan, satisfiesVersion } from '../../../../kernel/modules/compat.ts'
import type { ActionClass } from '../../../../kernel/actions.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { requiredModules, requirementCycles, requiresRangeProblem } from '../../../../kernel/modules/requires.ts'
import { isSwitchableModule, knownModules } from '../../../../kernel/module-switch.ts'
import { enableModuleSwitchInTransaction, moduleSwitchRow, refreshModuleSwitch } from '../../../../kernel/modules/module-switches.ts'
import { trustClaimProblems, trustOf, TRUST_CLAIM_KEYS, type ModuleTrust, type TrustApproval } from '../../../../kernel/modules/trust.ts'
import type { ReleaseKey } from '../../../../kernel/modules/release-keys.ts'
import { keyFingerprintFull, packageHash } from '../../../../kernel/modules/signing.ts'
import { SHADE_VERSION } from '../../../../kernel/version.ts'
import { contractProblems } from '../../../../kernel/upgrades/data-migrations.ts'
import { moduleHasMigrated } from '../../../../kernel/upgrades/migrations.ts'
import { dataMigrationRecords } from '../../../../kernel/upgrades/data-migration-runner.ts'
import { changelogBetween } from '../shared/changelog.ts'
import { DASH_STYLE_PATH, dashModulePath, type ModulePackageDash, type ModulePackageSite } from '../shared/dash-host.ts'
import { dashPartsView, dashPlacesBeyond, dashPlacesOf, ModuleDashPlaces, sidebarEntriesOf } from '../shared/dash-parts.ts'
import { InstallModulePackageConsent, InstallModulePackagesInput, PackageConsentInput } from '../shared/capabilities.ts'
import { packageCapabilities, packageUses, ModulePackageFile, PackedModulePackage, PackagePath, SHARED_MODULES, type InstalledModulePackage, type ModulePackageLeftOut, type ModulePackageLeftOutReason, type ModulePackageSummary } from '../shared/packages.ts'
import { agreedOptional, capabilityConsent, forgetCapabilityStates, optionalOn, recordCapabilityStates } from './capabilities.ts'

/** Unpacked packages, cached per packed object (WeakMap: the cache dies with the envelope). */
const unpackedCache = new WeakMap<object, ModulePackageFile>()

/**
 * A packed package as the full `ModulePackageFile`: decompresses the Brotli blob and parses it. Cached per packed
 * object: the first call decompresses, the rest read the cache. The signature is carried over from the envelope.
 */
export function unpackPackage(packed: PackedModulePackage): ModulePackageFile {
  const cached = unpackedCache.get(packed)
  if (cached) return cached
  const json = brotliDecompressSync(Buffer.from(packed.data, 'base64')).toString('utf8')
  const pkg = ModulePackageFile.parse({ ...JSON.parse(json), format: 2, ...(packed.signature ? { signature: packed.signature } : {}) })
  unpackedCache.set(packed, pkg)
  return pkg
}

/**
 * A full package as its packed form: the whole package (without its signature) as one Brotli-compressed blob. The
 * signature, if present, is carried over to the envelope — it covers the packed form, not the unpacked one.
 */
export function packPackage(pkg: ModulePackageFile): PackedModulePackage {
  const { signature, ...content } = pkg
  return {
    format: 2,
    encoding: 'brotli+base64',
    data: brotliCompressSync(JSON.stringify(content)).toString('base64'),
    ...(signature ? { signature } : {})
  }
}
import { moduleCapabilities } from './capabilities.sql.ts'
import { enabledDependents, refreshInstalledModuleSwitch } from './modules.ts'
import { turnOffModule } from './turn-off.ts'
import { signatureOf, type TrustedModuleKey } from './signatures.ts'
import { currentRevocations } from './revocations.ts'
import { moduleApprovals } from './approvals.sql.ts'
import { instanceRestarts, modulePackages, modulePreviousPackages, moduleStagedPackages } from './packages.sql.ts'
import { customRolesChanged, removeModuleRoles, teamMemberNames } from '../../../team/team/server/index.ts'
import { modules as modulesTable } from './modules.sql.ts'
import { untrustedModules } from './untrusted.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'

export type { ModulePackageSummary } from '../shared/packages.ts'

/*
 * Server packages of trusted modules (decision 0011): a server package signed by a trusted key, or approved by an admin
 * for exactly its hash where approvals are on (point 6, `approvalId`), is stored here and loaded by the API at its next
 * start (installs, updates and removals take effect after a restart, which an admin asks for here too). The API
 * unpacks and imports them (apps/api/src/installed/module-packages.ts); this file decides what may be installed.
 */

/**
 * The bare modules a bundled module.mjs imports: statements starting a line (`import … from "x"`, `import "x"`,
 * `export … from "x"`, as esbuild writes them) and `import("x")` with a literal. Text in strings ("from here") is
 * not an import.
 */
export function importedModules(code: string): string[] {
  const found = new Set<string>()
  const patterns = [
    /^[ \t]*(?:import|export)\b[^'"`;]*?\bfrom\s*["']([^"']+)["']/gm,
    /^[ \t]*import\s*["']([^"']+)["']/gm,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g
  ]
  for (const pattern of patterns) for (const match of code.matchAll(pattern)) found.add(match[1]!)
  return [...found].filter(name => !name.startsWith('.') && !name.startsWith('/')).sort()
}

/**
 * Checks a package as it was uploaded to install and says what installing it would do. Its trust is worked out by
 * `trustOf` (decision 0011), over the file exactly as uploaded (parsing would change the signed bytes).
 * - VALIDATION: not a package (the issues say where), a package claiming trust itself (`trust`, `trusted` or
 *   `approval`), made for another SHADE version, or importing a module the instance doesn't share (a library that
 *   should have been bundled, or a part of zod or drizzle SHADE doesn't share).
 * - FORBIDDEN: not signed with a key this instance trusts. Installing needs a signature; a package nobody signed is
 *   approved instead, where the operator switched approvals on (decision 0011 point 6, `approvals.ts`).
 * - CONFLICT-free by design: a package may replace the development folder of the same name, or update an installed one;
 *   an untrusted module of the same name must be removed first (VALIDATION).
 */
function checkPackage(file: unknown, trusted: readonly TrustedModuleKey[], releaseKeys: readonly ReleaseKey[], revocations: { keys: readonly string[], packages: readonly string[] } = { keys: [], packages: [] }): { pkg: ModulePackageFile, signedBy: string, official: boolean, staged: boolean } {
  const checked = checkedPackage(file, trusted, undefined, null, { later: true, releaseKeys, revocations })
  if ('error' in checked) {
    // The way left for a package nobody signed (decision 0011 point 6), said where the admin meets the refusal.
    if (checked.reason === 'signature' && checked.error.code === 'FORBIDDEN') {
      throw forbidden(`${checked.error.message}. An admin can approve a server package nobody signed under Approvals, where the operator switched approvals on (SHADE_PACKAGE_APPROVAL)`)
    }
    throw checked.error
  }
  if (checked.trust.by !== 'signature' && checked.trust.by !== 'official') throw forbidden({ key: 'packages.errors.signedOnly' }, 'Only server packages signed with a trusted key can be installed as trusted modules')
  return { pkg: checked.pkg, signedBy: checked.trust.key, official: checked.trust.by === 'official', staged: checked.later === true }
}

/**
 * Why a server package that `trustOf` doesn't trust is refused, in the words the admin and the log have always had:
 * changed after signing (VALIDATION), signed with a key this instance doesn't trust, or not signed (FORBIDDEN).
 */
function signatureRefusal(file: Record<string, unknown>, trusted: readonly TrustedModuleKey[]): ShadeError {
  let signature: ReturnType<typeof signatureOf>
  try {
    signature = signatureOf(file, trusted)
  } catch (error) {
    if (isShadeError(error)) return error
    throw error
  }
  return forbidden(signature.status === 'unknown'
    ? `This package is signed with "${signature.key}", a key this instance does not trust`
    : 'Only server packages signed with a trusted key can be installed as trusted modules')
}

/** The approvals `trustOf` reads besides the keys: `module_approvals` and whether approvals are on (decision 0011 point 6). */
export interface ApprovalsForTrust {
  approvals: readonly TrustApproval[]
  approvalsOn: boolean
}

/**
 * checkPackage's checks, saying which one failed: the reason a package is left out at start. Its trust first
 * (`trustOf`: official — signed by a release key of the image, decision 0019 point 6.1 — or signed by a trusted
 * key, or approved for exactly this hash while approvals are on); a package installed by an approval (`approvalId`)
 * that no longer holds is left out for its approval (`approval`), saying what lapsed.
 */
export function checkedPackage(file: unknown, trusted: readonly TrustedModuleKey[], approved: ApprovalsForTrust = { approvals: [], approvalsOn: false }, approvalId: string | null = null, options: { later?: boolean, releaseKeys?: readonly ReleaseKey[], revocations?: { keys: readonly string[], packages: readonly string[] } } = {}): { pkg: ModulePackageFile, trust: Extract<ModuleTrust, { level: 'trusted' }>, later?: true } | { reason: ModulePackageLeftOutReason, error: ShadeError } {
  // The input is either a packed envelope (from upload or storage) or a full unpacked package (from a caller that
  // already unpacked). Normalize to both forms: `packed` for signature and hash (what was signed), `raw` for the
  // content checks (trust claims, SHADE version, imports).
  const isPacked = typeof file === 'object' && file !== null && !Array.isArray(file) && 'encoding' in file && 'data' in file
  let packed: Record<string, unknown>
  let raw: Record<string, unknown>
  if (isPacked) {
    const parsedEnvelope = PackedModulePackage.safeParse(file)
    if (!parsedEnvelope.success) return { reason: 'invalid', error: fromZodError(parsedEnvelope.error) }
    packed = file as Record<string, unknown>
    try {
      raw = JSON.parse(brotliDecompressSync(Buffer.from(parsedEnvelope.data.data, 'base64')).toString('utf8')) as Record<string, unknown>
      // The signature lives on the envelope, not inside the blob: carry it into the content so the parsed package
      // keeps it and `packPackage` reproduces the same envelope.
      if (parsedEnvelope.data.signature) raw.signature = parsedEnvelope.data.signature
    } catch {
      return { reason: 'invalid', error: validation(INVALID_INPUT, 'Invalid input', [{ path: 'data', message: 'The package does not decompress' }]) }
    }
  } else {
    const parsed = ModulePackageFile.safeParse(file)
    if (!parsed.success) return { reason: 'invalid', error: fromZodError(parsed.error) }
    raw = file as Record<string, unknown>
    packed = packPackage(parsed.data) as unknown as Record<string, unknown>
  }
  const revocations = options.revocations ?? { keys: [], packages: [] }
  // A revoked package hash is left out whatever signs it (decision 0019 point 6.4, batch RS6b). The hash covers the
  // packed envelope: what was signed and stored.
  if (revocations.packages.includes(packageHash(packed))) {
    return { reason: 'revoked', error: forbidden({ key: 'packages.errors.revokedHash' }, 'This package is revoked: its hash is on the revocation list') }
  }
  const trust = trustOf({ format: 2, file: packed, trustedKeys: trusted, releaseKeys: options.releaseKeys ?? [], revocations, approvals: approved.approvals, approvalsOn: approved.approvalsOn, devFolder: null })
  const problems = packageProblems(raw, options)
  // A package claiming trust is refused for that first, whoever signed or approved it.
  if ('error' in problems && problems.reason === 'invalid') return problems
  if (trust?.level !== 'trusted' || trust.by === 'development') {
    // A key the revocation list names signs nothing here: left out for that, as a key taken out of the lists is.
    const revoked = revokedSignerOf(packed, trusted, options.releaseKeys ?? [], revocations.keys)
    if (revoked) return { reason: 'revoked', error: forbidden({ key: 'packages.errors.revokedKey', params: { key: revoked } }, `This package is revoked: its signing key "${revoked}" is on the revocation list`) }
    if (approvalId) return { reason: 'approval', error: forbidden(approvalLapsed(raw, approved, approvalId)) }
    return { reason: 'signature', error: signatureRefusal(packed, trusted) }
  }
  if ('error' in problems) return problems
  return { pkg: problems.pkg, trust, ...(problems.later ? { later: true as const } : {}) }
}

/** The name of the key that signed `file` when the revocation list revokes it, or null. */
function revokedSignerOf(file: Record<string, unknown>, trusted: readonly TrustedModuleKey[], releaseKeys: readonly ReleaseKey[], revokedKeys: readonly string[]): string | null {
  const signature = file.signature as { key?: unknown } | undefined
  if (!signature || typeof signature.key !== 'string') return null
  const key = [...trusted, ...releaseKeys.map(key => ({ name: key.id, publicKey: key.publicKey }))].find(candidate => candidate.name === signature.key)
  return key && revokedKeys.includes(keyFingerprintFull(key.publicKey)) ? signature.key : null
}

/** Why an approved package no longer runs, in one sentence for the log and the Modules screen. */
function approvalLapsed(file: Record<string, unknown>, approved: ApprovalsForTrust, approvalId: string): string {
  if (!approved.approvalsOn) return 'Approvals are switched off on this instance (SHADE_PACKAGE_APPROVAL), so a package an admin approved does not run'
  const approval = approved.approvals.find(candidate => candidate.id === approvalId)
  if (approval?.revokedAt) return `Its approval was revoked on ${approval.revokedAt.slice(0, 10)}`
  return `This version of ${typeof file.name === 'string' ? file.name : 'the package'} is not the one an admin approved`
}

/**
 * What a server package is checked for besides its trust, saying which check failed: a package (the schema), claiming
 * no trust itself, made for this SHADE, importing only what SHADE shares. Approving checks the same as signing (decision
 * 0011 point 6).
 */
export function packageProblems(file: unknown, options: { later?: boolean } = {}): { pkg: ModulePackageFile, later?: true } | { reason: ModulePackageLeftOutReason, error: ShadeError } {
  const parsed = ModulePackageFile.safeParse(file)
  if (!parsed.success) return { reason: 'invalid', error: fromZodError(parsed.error) }
  const pkg = parsed.data
  const whole = file as Record<string, unknown>
  // Nothing in a package is read for its trust; one that claims it is refused (belt-and-braces: the schema strips them).
  const claimed = TRUST_CLAIM_KEYS.filter(key => Object.hasOwn(whole, key))
  if (claimed.length) {
    const claims = trustClaimProblems(whole)
    return { reason: 'invalid', error: validation(INVALID_INPUT, 'Invalid input', claimed.map((key, at) => ({ path: key, message: claims[at]! }))) }
  }
  if (!satisfiesVersion(SHADE_VERSION, pkg.shade)) {
    // Made for a later SHADE, while installing: staged (batch UP2). Which modules it may import is that SHADE's to say,
    // so the start that switches it in checks them.
    if (options.later && onlyLaterThan(pkg.shade, SHADE_VERSION)) return { pkg, later: true }
    return { reason: 'shade', error: validation(INVALID_INPUT, 'Invalid input', [{ path: 'shade', message: `This package works with SHADE ${pkg.shade}; this is SHADE ${SHADE_VERSION}` }]) }
  }
  const foreign = importedModules(pkg.files['module.mjs']!).filter(name => !name.startsWith('node:') && !(SHARED_MODULES as readonly string[]).includes(name))
  if (foreign.length) {
    return { reason: 'modules', error: validation(INVALID_INPUT, 'Invalid input', [{ path: 'files.module.mjs', message: `This package imports modules this SHADE doesn't share: ${foreign.join(', ')}` }]) }
  }
  return { pkg }
}

/** An error in words, for the log and the Modules screen: its issues when it has them ("Invalid input" says nothing). */
export const detailOf = (error: ShadeError) => error.issues?.length ? error.issues.map(issue => issue.message).join('; ') : error.message

/** Where a stored package lists it shows in the admin (decision 0012); none when the list doesn't parse. */
const dashPlacesOfPackage = (pkg: { dashPlaces?: unknown }): ModuleDashPlaces => {
  const parsed = ModuleDashPlaces.safeParse(pkg.dashPlaces)
  return parsed.success ? dashPlacesBeyond(parsed.data, {}) : {}
}

/** The actions in `uses` that `before` did not list, sorted. */
const newOf = (uses: readonly string[], before: readonly string[]) => uses.filter(use => !before.includes(use))

/**
 * VALIDATION when an untrusted module of `name` is installed: read from `untrusted_modules`, not from what this process
 * loaded, so one installed since the last start counts too.
 */
export async function assertNoUntrustedNamed(db: DbOrTx, name: string): Promise<void> {
  const [untrusted] = await db.select({ name: untrustedModules.name }).from(untrustedModules).where(eq(untrustedModules.name, name))
  if (untrusted) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'name', message: `An untrusted ${name} module is installed; remove it first` }])
}

/** How a package is installed beside others: the packages of the same upload, and whether it is staged for a later SHADE (batch UP2). */
export interface InstallAlongside {
  /** The other packages installed with it, under one consent and one restart: what it builds on is checked with them in place. */
  alongside?: readonly ModulePackageFile[]
  /** Made for a later SHADE: it waits for that SHADE's start, and is checked against the modules as they will be then. */
  staged?: boolean
}

/**
 * What installing `pkg` would do, for the consent screen: install and approval alike (`signedBy` null for a package an
 * admin approves). `official` says the signer is a release key of the image (decision 0019 point 6.1), whose label
 * the screens show as "Official". VALIDATION when an untrusted module of its name is installed or what it builds on
 * doesn't hold, or when a package staged for a later SHADE updates no installed module (it is installed once SHADE
 * runs a version it fits).
 */
export async function summaryOf(db: DbOrTx, pkg: ModulePackageFile, signedBy: string | null, options: InstallAlongside = {}, official = false): Promise<ModulePackageSummary> {
  await assertNoUntrustedNamed(db, pkg.name)
  const [installed] = await db.select({ version: modulePackages.version, package: modulePackages.package }).from(modulePackages).where(eq(modulePackages.name, pkg.name))
  if (options.staged && !installed) {
    throw validation({ key: 'packages.errors.stagedNotInstalled', params: { plugin: pkg.name, range: pkg.shade } }, `The ${pkg.name} package works with SHADE ${pkg.shade}, not ${SHADE_VERSION}: install it once SHADE runs a version it works with`)
  }
  const inDevelopment = installedModules().some(plugin => plugin.name === pkg.name)
  const capabilities = packageCapabilities(pkg)
  const uses = packageUses(pkg)
  // Only a server package was consented to; a development folder never was.
  const before = installed ? packageCapabilities(installed.package) : null
  const consent = capabilityConsent({ plugin: pkg.name, version: pkg.version, trust: 'trusted', resolved: capabilities, installed: before, on: installed ? await optionalOn(db, pkg.name) : new Set() })
  const newUses = newOf(uses, installed ? packageUses(installed.package) : [])
  const dashPlaces = dashPlacesOfPackage(pkg)
  const { requires, sharedUses } = await requirementsOf(db, pkg, options)
  return {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    shade: pkg.shade,
    staged: options.staged === true,
    signedBy,
    official,
    replaces: installed ? 'installed' : inDevelopment ? 'development' : null,
    previousVersion: installed?.version ?? null,
    capabilities,
    consent,
    uses,
    newUses,
    asksForMore: !installed || consent.asksForMore || newUses.length > 0,
    dashPlaces,
    newDashPlaces: dashPlacesBeyond(dashPlaces, installed ? dashPlacesOfPackage(installed.package) : {}),
    requires,
    sharedUses,
    changelog: changelogBetween(pkg.changelog, installed?.version ?? null, pkg.version)
  }
}

/** A module as far as requirements go: its version, what it requires, uses, declares and shares of collections. */
interface InstalledForRequirements {
  version: string
  requires: Record<string, string>
  /** What its own actor may do (signed `uses`, or the running manifest's `uses`). */
  uses: readonly string[]
  /** Its own collections, by slug, where known (the modules running in this process). */
  collections: readonly string[]
  shares: readonly string[]
}

/**
 * The installed modules, for the requirement checks (decision 0012): the packages (also those waiting for a restart,
 * from their signed files) and the modules this process runs from development folders.
 */
async function installedForRequirements(db: DbOrTx, options: InstallAlongside = {}): Promise<Map<string, InstalledForRequirements>> {
  const installed = new Map<string, InstalledForRequirements>()
  for (const plugin of installedModules()) {
    if (plugin.sandbox) continue
    installed.set(plugin.name, {
      version: plugin.version,
      requires: requiredModules(plugin),
      uses: [...plugin.uses ?? []],
      collections: (plugin.collections ?? []).map(collection => collection.slug),
      shares: [...plugin.shares?.collections ?? []]
    })
  }
  // Built-in modules count as installed for the requirement checks (decision 0019 point 15.4): a package may
  // `requires` one (at SHADE's own version), and installing or enabling it switches the built-in one on (the cascade).
  for (const name of knownModules()) {
    if (!installed.has(name)) installed.set(name, { version: SHADE_VERSION, requires: {}, uses: [], collections: [], shares: [] })
  }
  const rows = await db.select({ name: modulePackages.name, version: modulePackages.version, package: modulePackages.package }).from(modulePackages)
  // A staged package is checked against the modules as they will be after its SHADE's start: the other staged ones in place.
  if (options.staged) rows.push(...await db.select({ name: moduleStagedPackages.name, version: moduleStagedPackages.version, package: moduleStagedPackages.package }).from(moduleStagedPackages))
  // The packages of the same upload replace what is installed of their names.
  for (const pkg of options.alongside ?? []) rows.push({ name: pkg.name, version: pkg.version, package: pkg as unknown as Record<string, unknown> })
  for (const row of rows) {
    const parsed = ModulePackageFile.safeParse(row.package)
    installed.set(row.name, {
      version: row.version,
      requires: requiredModules({ requires: parsed.success ? parsed.data.requires : undefined }),
      uses: packageUses(row.package),
      // The version waiting for a restart may declare others; what the running one declares is what is known.
      collections: installed.get(row.name)?.collections ?? [],
      shares: packageCapabilities(row.package).sharedCollections?.lines ?? []
    })
  }
  return installed
}

/** `collections.<slug>.<verb>`: the collection's slug and the verb, or null for any other action. */
function collectionAction(action: string): { slug: string, verb: string } | null {
  const match = /^collections\.([^.]+)\.([a-z]+)$/.exec(action)
  return match ? { slug: match[1]!, verb: match[2]! } : null
}

/**
 * The module a collection belongs to, among `plugins` (name → what it declares and shares): the one that declares or
 * shares it; failing that, by the namespace rule, the module with the longest name its slug starts with. Undefined
 * for core's collections and those of modules that are not installed.
 */
function ownerOf(slug: string, plugins: ReadonlyMap<string, Pick<InstalledForRequirements, 'collections' | 'shares'>>): string | undefined {
  for (const [name, plugin] of plugins) if (plugin.collections.includes(slug) || plugin.shares.includes(slug)) return name
  return [...plugins.keys()].filter(name => slug.startsWith(`${name}-`)).sort((a, b) => b.length - a.length)[0]
}

/**
 * What a package builds on, checked against what is installed (decision 0012), for the consent screen. VALIDATION,
 * naming both modules, when:
 * - it requires a module with a range that isn't within one major version (`*`, `>=1.0.0`, `1.x || 2.x`);
 * - a module it requires is not installed, or is of a version outside its range;
 * - an installed module requires this one with a range its new version is outside of (an update that would break it);
 * - with it, modules would require each other in a cycle;
 * - its own actor would act on another installed module's collection that it does not require, or that that module
 *   does not share;
 * - an installed module's actor acts on a collection of this one that its new version no longer shares (an update
 *   that shares less, or drops the collection).
 * The loader checks the same again at start, from the manifests; the API's start leaves out a module that fails them.
 */
export async function requirementsOf(db: DbOrTx, pkg: ModulePackageFile, options: InstallAlongside = {}): Promise<Pick<ModulePackageSummary, 'requires' | 'sharedUses'>> {
  const installed = await installedForRequirements(db, { ...options, alongside: (options.alongside ?? []).filter(other => other.name !== pkg.name) })
  const uses = packageUses(pkg)
  const issues: { path: string, message: string }[] = []
  const requires = Object.entries(pkg.requires ?? {}).map(([name, range]) => {
    const other = installed.get(name)
    const rangeProblem = requiresRangeProblem(pkg.name, name, range)
    if (name === pkg.name) issues.push({ path: 'requires', message: `${pkg.name} cannot require itself` })
    else if (rangeProblem) issues.push({ path: 'requires', message: rangeProblem })
    else if (!other) issues.push({ path: 'requires', message: `${pkg.name} requires ${name} ${range}: install ${name} first` })
    else if (!satisfiesVersion(other.version, range)) issues.push({ path: 'requires', message: `${pkg.name} requires ${name} ${range}, and ${name} ${other.version} is installed` })
    return { name, range, installed: other?.version ?? '' }
  })
  // The installed modules with this package in place of the version it replaces.
  const shares = packageCapabilities(pkg).sharedCollections?.lines ?? []
  const after = new Map(installed)
  after.set(pkg.name, { version: pkg.version, requires: requiredModules(pkg), uses, collections: installed.get(pkg.name)?.collections ?? [], shares })
  // A cycle through this package: the loader would leave every module in it out at the next start.
  for (const cycle of requirementCycles([...after].map(([name, other]) => ({ name, version: other.version, requires: other.requires })))) {
    if (cycle.includes(pkg.name)) issues.push({ path: 'requires', message: `Modules ${cycle.map(member => `"${member}"`).join(' → ')} would require each other in a cycle` })
  }
  for (const [name, other] of installed) {
    if (name === pkg.name || !Object.hasOwn(other.requires, pkg.name)) continue
    const range = other.requires[pkg.name]!
    if (!satisfiesVersion(pkg.version, range)) issues.push({ path: 'version', message: `${name} requires ${pkg.name} ${range}; this is ${pkg.version}` })
    for (const action of other.uses) {
      const use = collectionAction(action)
      if (use && !shares.includes(use.slug) && ownerOf(use.slug, installed) === pkg.name) {
        issues.push({ path: 'capabilities.sharedCollections', message: `${name} uses ${action}, which ${pkg.name} ${pkg.version} does not share` })
      }
    }
  }
  const shared = new Map<string, { plugin: string, collection: string, actions: string[] }>()
  for (const action of uses) {
    const use = collectionAction(action)
    if (!use) continue
    const owner = ownerOf(use.slug, after)
    // Core's collections, its own, and a required module that is missing (reported once, above).
    if (!owner || owner === pkg.name || !installed.has(owner)) continue
    if (!Object.hasOwn(pkg.requires ?? {}, owner)) {
      issues.push({ path: 'uses', message: `${pkg.name} uses ${action}, a collection of ${owner}, which ${pkg.name} does not require` })
      continue
    }
    if (!installed.get(owner)!.shares.includes(use.slug)) {
      issues.push({ path: 'uses', message: `${pkg.name} uses ${action}, a collection of ${owner} that ${owner} does not share` })
      continue
    }
    const entry = shared.get(use.slug) ?? { plugin: owner, collection: use.slug, actions: [] }
    entry.actions.push(use.verb)
    shared.set(use.slug, entry)
  }
  if (issues.length) throw validation(issues.map(issue => issue.message).join('; '), issues)
  return { requires, sharedUses: [...shared.values()] }
}

/** What installing `file` would do, for the consent screen. Permission: `packages.manage`. Errors as `checkPackage`. */
export async function inspectModulePackage(ctx: ServiceContext, file: unknown): Promise<ModulePackageSummary> {
  const [summary] = await inspectModulePackages(ctx, [file])
  return summary!
}

/**
 * What installing `files` together would do (batch UP2), one summary each, in their order: each checked with the others
 * in place. VALIDATION when two are of one module. Permission: `packages.manage`. Errors as `checkPackage`.
 */
export async function inspectModulePackages(ctx: ServiceContext, files: readonly unknown[]): Promise<ModulePackageSummary[]> {
  assertCan(ctx.actor, 'packages.manage')
  const checked = await checkedUpload(ctx, files)
  const summaries: ModulePackageSummary[] = []
  for (const { pkg, signedBy, official, staged } of checked) summaries.push(await summaryOf(db(ctx), pkg, signedBy, { alongside: checked.map(other => other.pkg), staged }, official))
  return summaries
}

/** Each file of one upload checked (`checkPackage`), refusing two of one module. */
async function checkedUpload(ctx: ServiceContext, files: readonly unknown[]): Promise<{ pkg: ModulePackageFile, signedBy: string, official: boolean, staged: boolean }[]> {
  // A revoked package is not installed, whatever signs it (decision 0019 point 6.4, batch RS6b).
  const revocations = await currentRevocations(ctx)
  const checked = files.map(file => checkPackage(file, ctx.trustedModuleKeys ?? [], ctx.releaseKeys ?? [], revocations))
  const twice = checked.map(({ pkg }) => pkg.name).filter((name, at, names) => names.indexOf(name) !== at)
  if (twice.length) throw validation({ key: 'packages.errors.packageTwice', params: { plugin: twice[0]! } }, `Two packages of ${twice[0]} in one upload: choose one`)
  return checked
}

/**
 * Installs a server package, or updates an installed one, as a trusted module; it runs after the next restart.
 * - Permission: `packages.manage`. Errors as `checkPackage`.
 * - Its capabilities against its trust (decision 0011; module platform design §3.5): VALIDATION, one sentence each,
 *   when it requires one a trusted module may not have or this SHADE does not offer yet.
 * - The consent (decision 0011 point 12): `consent.capabilities` must name every capability that asks again (all of
 *   them for a new install), each required one on; optional ones are on only when named on (an update keeps what was
 *   on, unless it asks again). `consent.uses` must cover every action its own actor may perform that the installed
 *   version's could not. Otherwise VALIDATION: an update that asks for more is consented to again.
 * - Records the capabilities' states (`module_capabilities`) in the same transaction.
 * - A package made for a later SHADE is staged instead (batch UP2, `storePackage`).
 * - Audit `packages.install` (or `packages.stage`), with the capabilities and uses, the modules it requires and the shared
 *   collections it uses (0012).
 */
export async function installModulePackage(ctx: ServiceContext, file: unknown, consent: InstallModulePackageConsent): Promise<ModulePackageSummary> {
  assertCan(ctx.actor, 'packages.manage')
  const { accepted, ...rest } = parseInput(InstallModulePackageConsent, consent)
  const [summary] = await installModulePackages(ctx, { ...rest, packages: [{ file, ...(accepted ? { accepted } : {}) }] })
  return summary!
}

/**
 * Installs several server packages at once (batch UP2), under one consent and one restart: each as
 * `installModulePackage` installs one, checked with the others in place (one may require another's new version), in one
 * transaction, so all are stored or none. An audit entry each.
 */
export async function installModulePackages(ctx: ServiceContext, input: InstallModulePackagesInput): Promise<ModulePackageSummary[]> {
  assertCan(ctx.actor, 'packages.manage')
  const { packages } = parseInput(InstallModulePackagesInput, input)
  const accepted = packages.map(item => parseInput(PackageConsentInput, item.accepted ?? {}))
  const checked = await checkedUpload(ctx, packages.map(item => item.file))
  const alongside = checked.map(({ pkg }) => pkg)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // One install at a time, so the version consented against is the one replaced.
    await advisoryLock(tx, 'module-packages')
    const summaries: ModulePackageSummary[] = []
    for (const [at, { pkg, signedBy, official, staged }] of checked.entries()) {
      const { summary, on } = await storePackage(tx, ctx, { pkg, file: packages[at]!.file as Record<string, unknown>, signedBy, official, approvalId: null, accepted: accepted[at]!, alongside, staged })
      const words = official ? `${pkg.version} (trusted, official)` : `${pkg.version} (trusted, signed by ${signedBy})`
      await recordAudit(withDb(ctx, tx), ctx, {
        action: staged ? 'packages.stage' : 'packages.install',
        targetType: 'package',
        targetId: pkg.name,
        summary: staged
          ? `Staged the ${pkg.name} package ${words}, for SHADE ${pkg.shade}`
          : summary.previousVersion
            ? `Updated the ${pkg.name} package from ${summary.previousVersion} to ${words}`
            : `Installed the ${pkg.name} package ${words}`,
        meta: {
          version: pkg.version,
          signedBy,
          ...(official ? { signer: 'official' } : {}),
          replaces: summary.replaces,
          ...(staged ? { shade: pkg.shade } : {}),
          ...(checked.length > 1 ? { with: checked.filter(other => other.pkg.name !== pkg.name).map(other => other.pkg.name) } : {}),
          capabilities: summary.consent.capabilities.map(item => ({ name: item.name, need: item.need, on: item.need === 'required' || on.has(item.name), lines: item.lines })),
          asksAgain: summary.consent.capabilities.filter(item => item.asksAgain).map(item => item.name),
          uses: summary.uses,
          newUses: summary.newUses,
          requires: pkg.requires ?? {},
          sharedUses: summary.sharedUses
        }
      })
      summaries.push(summary)
    }
    return summaries
  }).then(async (summaries) => {
    // The cascade may have switched built-in modules on: re-read that switch and tell the other containers.
    await refreshModuleSwitch(db(ctx))
    announce(ctx, 'modules', 'enabled')
    return summaries
  })
}

/**
 * Checks `accepted` against what installing `pkg` asks (`summaryOf`): every capability that asks again and the new
 * uses agreed to, what it builds on holding. Reads only: the approval runs it before taking the sign-in-again ticket,
 * and `storePackage` again under the lock. VALIDATION otherwise.
 */
export async function checkConsent(db: DbOrTx, pkg: ModulePackageFile, signedBy: string | null, accepted: z.output<typeof PackageConsentInput>, options: InstallAlongside = {}, official = false): Promise<{ summary: ModulePackageSummary, on: Set<CapabilityName> }> {
  await assertContractMet(db, pkg)
  const summary = await summaryOf(db, pkg, signedBy, options, official)
  const on = agreedOptional(summary.consent, accepted.capabilities)
  const unaccepted = summary.newUses.filter(use => !accepted.uses.includes(use))
  if (unaccepted.length) {
    throw validation({ key: 'packages.errors.agreeCan' }, 'Agree to what this module can do', [{ path: 'accepted', message: `Not agreed to: uses ${unaccepted.join(', ')}` }])
  }
  return { summary, on }
}

/**
 * Refuses a package whose `contractAfter` names a data migration of the module not done yet at that version (decision
 * 0004 point 6.1), so the version installed now keeps running until it is: VALIDATION, naming the first. A module none
 * of whose schema migrations ran (a first install) has nothing to wait for.
 */
export async function assertContractMet(db: DbOrTx, pkg: Pick<ModulePackageFile, 'name' | 'version' | 'contractAfter'>): Promise<void> {
  if (!pkg.contractAfter || !Object.keys(pkg.contractAfter).length) return
  const [problem] = contractProblems(pkg.name, pkg.contractAfter, await dataMigrationRecords(db), !(await moduleHasMigrated(db, pkg.name)))
  if (problem) throw validation({ key: 'packages.errors.contractAfter', params: { plugin: pkg.name, version: pkg.version, task: problem.name } }, `The ${pkg.name} plugin ${pkg.version}: ${problem.problem}`)
}

/**
 * Stores a checked package as the installed one, inside the caller's transaction under the `shade:module-packages`
 * lock: the consent checked against what is installed (every capability that asks again, the new uses), the row
 * written (signed, or with its approval) and the capabilities' states recorded. Install and approval alike. The
 * version it replaces is kept, with its states, to switch back to (`keepReplaced`); a package staged for its module
 * goes, since it was consented to against the version replaced. A package made for a later SHADE (`staged`) is stored
 * apart with what was agreed to, and switches in at that SHADE's start (`switchInStagedPackages`).
 */
export async function storePackage(tx: DbOrTx, ctx: ServiceContext, input: { pkg: ModulePackageFile, file: Record<string, unknown>, signedBy: string | null, official?: boolean, approvalId: string | null, accepted: z.output<typeof PackageConsentInput> } & InstallAlongside): Promise<{ summary: ModulePackageSummary, on: Set<CapabilityName> }> {
  const { pkg, signedBy, official = false, approvalId, accepted, alongside, staged } = input
  // Store the unpacked package: the database keeps the full object so every reader works with plain fields. The
  // packed envelope is the transmitted form (upload, file); `checkedPackage` packs before verifying the signature,
  // and packing is deterministic, so the signature always checks against the same bytes.
  const stored = pkg as unknown as Record<string, unknown>
  const { summary, on } = await checkConsent(tx, pkg, signedBy, accepted, { alongside, staged }, official)
  // The signer the package was installed under (decision 0019 point 6.1; question 2 of the RS6 split): the release key
  // makes it "official", an approval "approved", else the operator key's name — so the label stays true after a key is
  // added or removed.
  const signer = approvalId ? 'approved' : official ? 'official' : signedBy
  if (staged) {
    if (!signedBy) throw forbidden({ key: 'packages.errors.signedOnly' }, 'Only server packages signed with a trusted key can be installed as trusted modules')
    const values = { version: pkg.version, package: stored, signedBy, accepted: accepted as Record<string, unknown>, stagedBy: teamMemberIdOf(ctx), createdAt: new Date() }
    await tx.insert(moduleStagedPackages).values({ name: pkg.name, ...values })
      .onConflictDoUpdate({ target: moduleStagedPackages.name, set: values })
    return { summary, on }
  }
  await keepReplaced(tx, pkg.name, pkg.version)
  await tx.delete(moduleStagedPackages).where(eq(moduleStagedPackages.name, pkg.name))
  const values = { version: pkg.version, package: stored, signedBy, signer, approvalId, installedBy: teamMemberIdOf(ctx) }
  await tx.insert(modulePackages).values({ name: pkg.name, ...values })
    .onConflictDoUpdate({ target: modulePackages.name, set: { ...values, updatedAt: new Date() } })
  await recordCapabilityStates(tx, teamMemberIdOf(ctx), pkg.name, summary.consent, summary.capabilities, on)
  // The cascade (decision 0019 point 15.4): a required built-in module that is off is switched on with the install.
  await switchOnRequiredBuiltIns(tx, ctx, pkg)
  forgetCapabilityStates(ctx)
  return { summary, on }
}

/**
 * Switches on the switchable built-in modules `pkg` requires that are off, in the caller's transaction, each audited
 * (`modules.enable`, naming the package that required it). The generic cascade of decision 0019 point 15.4: enabling
 * also switches on what a module requires. After the commit the caller refreshes the switch.
 */
async function switchOnRequiredBuiltIns(tx: DbOrTx, ctx: ServiceContext, pkg: ShadeModule | ModulePackageFile): Promise<void> {
  for (const required of Object.keys(requiredModules(pkg))) {
    if (!isSwitchableModule(required) || !knownModules().includes(required)) continue
    const row = await moduleSwitchRow(tx, required)
    if (row && !row.enabled) {
      await enableModuleSwitchInTransaction(tx, required, teamMemberIdOf(ctx))
      await recordAudit(withDb(ctx, tx), ctx, {
        action: 'modules.enable',
        targetType: 'module',
        targetId: required,
        summary: `Switched the ${required} module on: the ${pkg.name} package requires it`,
        meta: { requiredBy: pkg.name }
      })
    }
  }
}

/**
 * Keeps the installed package of `name` as its previous version, with its capabilities' states, before `version`
 * replaces it (batch UP2); one is kept per module. Reinstalling the same version keeps what was kept before.
 */
export async function keepReplaced(tx: DbOrTx, name: string, version: string): Promise<void> {
  const [installed] = await tx.select().from(modulePackages).where(eq(modulePackages.name, name))
  if (!installed || installed.version === version) return
  const states = await tx.select().from(moduleCapabilities).where(eq(moduleCapabilities.module, name))
  const values = {
    version: installed.version,
    package: installed.package,
    signedBy: installed.signedBy,
    approvalId: installed.approvalId,
    installedBy: installed.installedBy,
    capabilities: states.map(row => ({ capability: row.capability, state: row.state, reason: row.reason, params: row.params, agreedBy: row.agreedBy, agreedAt: row.agreedAt.toISOString() })),
    replacedAt: new Date()
  }
  await tx.insert(modulePreviousPackages).values({ name, ...values })
    .onConflictDoUpdate({ target: modulePreviousPackages.name, set: values })
}

/**
 * Removes a server package: a module that is on first goes through the guided switch-off (`turnOffModule`: guards,
 * `onDisable`, the event, the admins' email), and it stops running after the next restart. Its tables, data
 * and settings stay, like a module that is switched off; installed again, it starts off. Its team roles go now, and
 * their members are deactivated (module roles). Permission: `packages.manage`. NOT_FOUND. CONFLICT while a module that is
 * on requires it (decision 0012). Audit `packages.remove`, with how many roles went and members were deactivated.
 */
export async function removeModulePackage(ctx: ServiceContext, name: string): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  // A module that is on goes through the guided switch-off first (its guards, `onDisable`, the event the other modules hear, the
  // admins' email); a module this process has not loaded (installed since the start) has no code here to ask.
  const [switched] = await db(ctx).select({ enabled: modulesTable.enabled }).from(modulesTable).where(eq(modulesTable.name, name))
  if (switched?.enabled && installedModules().some(plugin => plugin.name === name)) await turnOffModule(ctx, name, {})
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Not while an install is in flight (its lock first, as an install takes it): the install read what was agreed to
    // for the version this removes, and would ask consent only for what is new against it.
    await advisoryLock(tx, 'module-packages')
    // One switch at a time (switchModule's lock): a module that builds on it (decision 0012) is not switched on meanwhile.
    await advisoryLock(tx, 'packages')
    const dependents = enabledDependents(name, new Map((await tx.select().from(modulesTable)).map(row => [row.name, row])))
    if (dependents.length) throw conflict({ key: 'packages.errors.neededBy', params: { plugins: dependents.map(other => `"${other}"`).join(', '), plugin: name } }, `${dependents.map(other => `"${other}"`).join(', ')} need "${name}": switch them off first`)
    const [removed] = await tx.delete(modulePackages).where(eq(modulePackages.name, name)).returning()
    if (!removed) throw notFound({ key: 'packages.errors.packageNotFound' }, 'Package not found')
    // The version kept to switch back to and one staged go with it (batch UP2): installed again, it starts afresh.
    await tx.delete(modulePreviousPackages).where(eq(modulePreviousPackages.name, name))
    await tx.delete(moduleStagedPackages).where(eq(moduleStagedPackages.name, name))
    await tx.update(modulesTable).set({ enabled: false }).where(eq(modulesTable.name, name))
    // What was agreed to goes with the package: installed again, it is asked again.
    await tx.delete(moduleCapabilities).where(eq(moduleCapabilities.module, name))
    // Its team roles go, and their members are deactivated, kept with their history (module roles).
    const roles = await removeModuleRoles(withDb(ctx, tx), ctx, name)
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.remove', targetType: 'package', targetId: name, summary: `Removed the ${name} package ${removed.version}`, meta: { version: removed.version, ...roles } })
  })
  await customRolesChanged(ctx)
  await refreshInstalledModuleSwitch(ctx)
  // Switched off in every container at once (decision 0007 point 3).
  forgetCapabilityStates(ctx)
  announce(ctx, 'packages', 'removed')
}

/**
 * The server packages, and whether this process runs a different set (`loaded`: name → version it loaded at
 * start), in which case a restart is pending. A package this process left out at start (`leftOut`: name → the version
 * and why) says why while that version is still the one installed; a restart would leave it out again, so it asks for
 * none. Permission: `packages.read`. The Modules screen's list adds their other versions (`listModulePackages`,
 * `package-versions.ts`).
 */
export async function listInstalledPackages(ctx: ServiceContext, loaded: Readonly<Record<string, string>>, leftOut: Readonly<Record<string, ModulePackageLeftOut>> = {}): Promise<{ packages: Omit<InstalledModulePackage, 'staged' | 'kept'>[], restartPending: boolean }> {
  assertCan(ctx.actor, 'packages.read')
  const rows = await db(ctx).select().from(modulePackages).orderBy(modulePackages.name)
  // An approved package's approval (decision 0011 point 6): who approved it, when, and whether it was revoked since.
  const approvalIds = rows.flatMap(row => row.approvalId ? [row.approvalId] : [])
  const approvalRows = approvalIds.length
    ? await db(ctx).select({ id: moduleApprovals.id, approvedAt: moduleApprovals.approvedAt, revokedAt: moduleApprovals.revokedAt, approvedById: moduleApprovals.approvedBy })
        .from(moduleApprovals).where(inArray(moduleApprovals.id, approvalIds))
    : []
  const approvers = await teamMemberNames(ctx, approvalRows.map(row => row.approvedById))
  const approvals = new Map(approvalRows.map(row => [row.id, { ...row, approvedBy: (row.approvedById && approvers.get(row.approvedById)) || null }]))
  const packages = rows.map((row) => {
    const left = leftOut[row.name]?.version === row.version ? leftOut[row.name]! : null
    const approval = row.approvalId ? approvals.get(row.approvalId) : undefined
    return {
      name: row.name,
      version: row.version,
      description: typeof row.package.description === 'string' ? row.package.description : '',
      signedBy: row.signedBy,
      /** The signer it was installed under: "official", the operator key's name, or "approved" (decision 0019 point 6.1). */
      signer: row.signer ?? (row.signedBy ? row.signedBy : 'approved'),
      approval: approval ? { approvedBy: approval.approvedBy, approvedAt: approval.approvedAt.toISOString(), revoked: approval.revokedAt !== null } : null,
      installedAt: row.updatedAt.toISOString(),
      installedBy: row.installedBy,
      active: loaded[row.name] === row.version,
      leftOut: left ? { reason: left.reason, detail: left.detail } : null
    }
  })
  const removed = Object.keys(loaded).some(name => !rows.some(row => row.name === name))
  return { packages, restartPending: removed || packages.some(item => !item.active && !item.leftOut) }
}

/**
 * Asks every API process to restart (they stop gracefully; the platform starts them again). The row is the request;
 * the `restart` message makes every container check it at once (decision 0007 point 3), and each checks it every 60
 * seconds anyway. Permission: `packages.manage`. Audit `packages.restart`.
 */
export async function requestRestart(ctx: ServiceContext): Promise<{ requestedAt: string }> {
  assertCan(ctx.actor, 'packages.manage')
  const row = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [created] = await tx.insert(instanceRestarts).values({ requestedBy: teamMemberIdOf(ctx) }).returning()
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.restart', targetType: 'package', summary: 'Asked the API to restart, for server packages' })
    return created!
  })
  announce(ctx, 'restart', 'requested')
  return { requestedAt: row.requestedAt.toISOString() }
}

/** When the latest restart was asked for, or null. No permission check: read by every process. */
export async function latestRestartRequest(ctx: DataContext): Promise<Date | null> {
  const [row] = await db(ctx).select({ at: instanceRestarts.requestedAt }).from(instanceRestarts).orderBy(desc(instanceRestarts.requestedAt)).limit(1)
  return row?.at ?? null
}

/** Every approval of `module_approvals`, revoked ones included, as `trustOf` reads them. */
export async function approvalsForTrust(db: DbOrTx): Promise<TrustApproval[]> {
  const rows = await db.select().from(moduleApprovals)
  return rows.map(row => ({ id: row.id, name: row.name, hash: row.hash, approvedBy: row.approvedBy, approvedAt: row.approvedAt.toISOString(), revokedAt: row.revokedAt?.toISOString() ?? null }))
}

/**
 * The packages to load at start: every installed one that still checks out (its trust worked out again by `trustOf`
 * against this instance's trusted keys and, while `SHADE_PACKAGE_APPROVAL` is on, its approvals; its SHADE version, its
 * imports), with that trust by name (`trust`: the Modules page's badges); the others are left out with the reason, so
 * the API can say why, in its log and on the Modules screen (listModulePackages). An approved package whose approval no
 * longer holds (approvals off, revoked, another hash) is left out with reason `approval`. No permission check: start-up.
 */
export async function modulePackagesForStart(ctx: DataContext, trusted: readonly TrustedModuleKey[], options: { approvalsOn?: boolean, releaseKeys?: readonly ReleaseKey[], revocations?: { keys: readonly string[], packages: readonly string[] } } = {}): Promise<{ packages: ModulePackageFile[], skipped: ({ name: string } & ModulePackageLeftOut)[], trust: Record<string, ModuleTrust> }> {
  const rows = await db(ctx).select().from(modulePackages).orderBy(modulePackages.name)
  const approved: ApprovalsForTrust = { approvals: await approvalsForTrust(db(ctx)), approvalsOn: options.approvalsOn ?? false }
  const packages: ModulePackageFile[] = []
  const skipped: ({ name: string } & ModulePackageLeftOut)[] = []
  const trust: Record<string, ModuleTrust> = {}
  for (const row of rows) {
    const checked = checkedPackage(row.package, trusted, approved, row.approvalId, { releaseKeys: options.releaseKeys ?? [], revocations: options.revocations })
    if ('error' in checked) {
      skipped.push({ name: row.name, version: row.version, reason: checked.reason, detail: detailOf(checked.error) })
    } else {
      packages.push(checked.pkg)
      trust[checked.pkg.name] = checked.trust
    }
  }
  return { packages, skipped, trust }
}

const PlanFields = ModulePackageFile.pick({ shade: true, requires: true, contractAfter: true })

/**
 * The installed server packages as the update preview's plan needs them (decision 0004 point 6, batch UP1): each one's
 * version, the SHADE versions it works with, what it requires and its `contractAfter` marks, from the stored package.
 * No permission check: the caller's (`previewUpdate`) checked `upgrades.preview`.
 */
export async function installedPackagesForPlan(ctx: DataContext): Promise<{ name: string, version: string, shade: string, requires?: Record<string, string>, contractAfter?: Record<string, number> }[]> {
  return planPackagesOf(await db(ctx).select({ name: modulePackages.name, version: modulePackages.version, package: modulePackages.package }).from(modulePackages).orderBy(modulePackages.name))
}

/** The staged packages as the update preview's plan needs them (batch UP2): the target's `modules`, which replace the installed ones. */
export async function stagedPackagesForPlan(ctx: DataContext): Promise<{ name: string, version: string, shade: string, requires?: Record<string, string>, contractAfter?: Record<string, number> }[]> {
  return planPackagesOf(await db(ctx).select({ name: moduleStagedPackages.name, version: moduleStagedPackages.version, package: moduleStagedPackages.package }).from(moduleStagedPackages).orderBy(moduleStagedPackages.name))
}

function planPackagesOf(rows: { name: string, version: string, package: Record<string, unknown> }[]) {
  return rows.map(({ name, version, package: stored }) => {
    const pkg = PlanFields.parse(stored)
    return { name, version, shade: pkg.shade, ...(pkg.requires ? { requires: pkg.requires } : {}), ...(pkg.contractAfter ? { contractAfter: pkg.contractAfter } : {}) }
  })
}

/** What a loaded package's manifest does beyond what its admin agreed to (`unlistedCapabilities`). */
export interface UnlistedCapabilities {
  /** Capabilities, and lines of capabilities, its manifest needs that its signed declaration leaves out. */
  capabilities: ResolvedCapabilities
  /** Actions its own actor may perform that its signed `uses` leave out. */
  uses: string[]
}

/**
 * What a loaded package's manifest does beyond its signed declaration (decision 0011): its derived capabilities
 * (`derivedCapabilities`) against the declaration (`capabilitiesBeyond`), and its `uses` against the signed ones. The
 * API leaves a package out for which this is not empty (`hasUnlistedCapabilities`): the consent the admin gave covered
 * the declaration, not the code.
 */
export function unlistedCapabilities(plugin: ShadeModule, pkg: ModulePackageFile): UnlistedCapabilities {
  return {
    capabilities: capabilitiesBeyond(derivedCapabilities(plugin), packageCapabilities(pkg)),
    uses: newOf([...new Set(plugin.uses ?? [])].sort(), packageUses(pkg))
  }
}

/** True when a package's manifest does anything its signed declaration leaves out. */
export const hasUnlistedCapabilities = (unlisted: UnlistedCapabilities): boolean => hasCapabilities(unlisted.capabilities) || unlisted.uses.length > 0

/** What `unlistedCapabilities` found, in one line for the log and the Modules screen. */
export function describeUnlisted(unlisted: UnlistedCapabilities): string {
  return [describeCapabilities(unlisted.capabilities), unlisted.uses.length ? `uses ${unlisted.uses.join(', ')}` : ''].filter(Boolean).join('; ')
}

/**
 * Where a loaded package's manifest shows in the admin that its signed list leaves out (decision 0012; nothing when
 * the list covers it). The API refuses to load a package for which this is not empty, as for its capabilities: what the
 * consent screen showed is what runs.
 */
export function unlistedDashPlaces(plugin: ShadeModule, pkg: ModulePackageFile): ModuleDashPlaces {
  return dashPlacesBeyond(dashPlacesOf(plugin.admin), dashPlacesOfPackage(pkg))
}

/** A package this process loaded at start, with its manifest. */
export interface LoadedModulePackage {
  plugin: ShadeModule
  pkg: ModulePackageFile
}

/** Where the admin fetches a loaded package's files (`modulePackageFile`). */
const fileUrl = (pkg: ModulePackageFile, path: string) => `/api/packages/server/${pkg.name}/${pkg.version}/${path}`

/**
 * A package's texts per language, from its `admin.locales` folder: its admin texts (`<language>.json`), or with a
 * `kind`, the translations of its definitions' texts (`labels.<language>.json`) or error messages
 * (`errors.<language>.json`).
 */
function textsOf(plugin: ShadeModule, pkg: ModulePackageFile, kind?: 'labels' | 'errors'): Record<string, Record<string, string>> {
  const folder = plugin.admin?.locales?.replace(/^\.\//, '').replace(/\/$/, '')
  if (!folder) return {}
  const name = new RegExp(`^${kind ? `${kind}\\.` : ''}([a-z]{2}(?:-[A-Za-z]+)?)\\.json$`)
  const texts: Record<string, Record<string, string>> = {}
  for (const [path, content] of Object.entries(pkg.files)) {
    const match = path.startsWith(`${folder}/`) ? name.exec(path.slice(folder.length + 1)) : null
    if (!match) continue
    try {
      texts[match[1]!] = JSON.parse(content) as Record<string, string>
    } catch {
      // A file that isn't JSON leaves that language without the module's texts; its keys show instead.
    }
  }
  return texts
}

/**
 * What the admin needs of the loaded packages to show their screens (roadmap 15.3): their pages (the compiled
 * modules' URLs), sidebar entries and group, dashboard widgets and entry panels (decision 0012), permissions, texts
 * and stylesheet. Every signed-in user: the sidebar, the dashboard and the entry editor are built from it; what they
 * show is decided by the actions, as for every screen, and what a part reads or changes by the API, with the editor's
 * own rights. Settings sections are module configuration: only admins (`packages.manage`) get them. UNAUTHORIZED
 * without a session.
 */
export function modulePackagesDash(ctx: ServiceContext, loaded: readonly LoadedModulePackage[]): ModulePackageDash[] {
  assertSignedIn(ctx.actor)
  const admin = can(ctx.actor, 'packages.manage')
  return loaded.filter(({ plugin }) => plugin.admin || plugin.permissions || plugin.collections?.length).map(({ plugin, pkg }) => ({
    ...dashPartsView(plugin.admin, file => fileUrl(pkg, dashModulePath(file)), admin),
    name: pkg.name,
    version: pkg.version,
    pages: (plugin.admin?.pages ?? []).map(page => ({ path: page.path, name: page.name ?? `${plugin.name}${page.path.replaceAll('/', '-')}`, module: fileUrl(pkg, dashModulePath(page.file)), ...(page.fullScreen ? { fullScreen: true } : {}) })),
    sidebar: sidebarEntriesOf(plugin.admin).map(entry => ({
      label: entry.label,
      icon: entry.icon,
      to: entry.to,
      requires: entry.requires,
      ...(entry.badge ? { badge: `/api/packages/${plugin.name}${entry.badge}` } : {}),
      ...(entry.area ? { area: entry.area } : {}),
      ...(entry.section ? { section: entry.section } : {}),
      ...(entry.keywords?.length ? { keywords: entry.keywords } : {})
    })),
    permissions: plugin.permissions
      ? { actions: Object.fromEntries(Object.entries(plugin.permissions.actions).map(([action, classes]) => [action, [...classes as readonly ActionClass[]]])), grants: Object.fromEntries(Object.entries(plugin.permissions.grants ?? {}).map(([role, list]) => [role, [...(list ?? [])]])) }
      : null,
    collections: JSON.parse(JSON.stringify(plugin.collections ?? [])) as unknown[],
    messages: textsOf(plugin, pkg),
    labels: textsOf(plugin, pkg, 'labels'),
    errors: textsOf(plugin, pkg, 'errors'),
    style: DASH_STYLE_PATH in pkg.files ? fileUrl(pkg, DASH_STYLE_PATH) : null
  }))
}

/**
 * One compiled admin file of a loaded package (`dash-dist/…`), as the admin imports it. Only the version this process
 * runs is served, so a page never mixes with an update waiting for a restart. UNAUTHORIZED without a session; NOT_FOUND
 * for any other file.
 */
export function modulePackageFile(ctx: ServiceContext, loaded: readonly LoadedModulePackage[], name: string, version: string, path: string): { contents: string, type: string } {
  assertSignedIn(ctx.actor)
  const pkg = loaded.find(({ pkg }) => pkg.name === name && pkg.version === version)?.pkg
  const files = pkg?.files
  const content = path.startsWith('dash-dist/') ? files?.[path] : undefined
  if (content === undefined) throw notFound({ key: 'packages.errors.fileNotFound' }, 'File not found')
  return { contents: content, type: path.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8' }
}

/**
 * The site parts of the loaded packages (their `site/` and `shared/` sources), which the site build compiles with
 * the site (roadmap 15.3). Site parts of packages that are off never reach a page, as for SHADE's own modules.
 * Permission: `content.read` (the build's read token).
 */
export function modulePackagesSite(ctx: ServiceContext, loaded: readonly LoadedModulePackage[]): ModulePackageSite[] {
  assertCan(ctx.actor, 'content.read')
  return loaded
    .map(({ pkg }) => ({ name: pkg.name, version: pkg.version, files: Object.fromEntries(Object.entries(pkg.files).filter(([path]) => path.startsWith('site/') || path.startsWith('shared/'))) }))
    .filter(part => Object.keys(part.files).some(path => path.startsWith('site/')))
}
