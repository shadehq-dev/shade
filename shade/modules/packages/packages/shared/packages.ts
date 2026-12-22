import * as z from 'zod'
import { ModuleChangelog, type ModuleChangelogEntry } from './changelog.ts'
import { listCoreActions, mayHold } from '../../../../kernel/permissions.ts'
import type { ResolvedCapabilities } from '../../../../kernel/modules/capabilities/index.ts'
import { ModuleDashPlaces } from './dash-parts.ts'
import { ResolvedCapabilitiesSchema, type CapabilityConsent } from './capabilities.ts'

/*
 * A server package (decision 0011): a manifest, `<name>-<version>.shade-module/manifest.json`, made by
 * `shade-module build` and installed as a trusted module when it is signed by a trusted key or an admin approved it
 * (point 6). Format 3; formats 1 (sandbox, untrusted.ts) and 2 (files inline) are no longer read. Its `files` list
 * mirrors the module's folder by content hash: each file's bytes are stored once in `module_package_files`, keyed by their
 * SHA-256, so identical files across packages and versions are stored once, and an update sends only what changed.
 * The signature covers the manifest (the hashes, not the bytes); installing verifies each file's hash against it.
 */

/**
 * What a package takes from the instance instead of bundling it: the SDK, and the libraries whose values cross
 * between a module and core (schemas, tables, queries), which must be the instance's own copies (0011).
 * Packaging leaves these out; the API resolves a package's imports of them to its own; installing refuses a package
 * that imports any other module of these libraries.
 */
export const SHARED_MODULES = ['@shadestack/module-sdk/server', '@shadestack/module-sdk/shared', 'zod', 'drizzle-orm', 'drizzle-orm/pg-core'] as const

/**
 * The core actions a module's own actor can be granted in `uses` (decision 0011), from the registry: each has its own
 * consent text.
 */
export function moduleGrantableCoreActions(): string[] {
  return listCoreActions().filter(action => mayHold('package', action))
}

/**
 * An action a module's actor is granted, as the install consent words it (decision 0011): the translation key under
 * `packages.packages.consent.uses` and the values its text needs. A core action has its own text, a collection's action
 * names the collection (by slug: the screen shows its name when it knows it), its publish and delete saying what they
 * change, and anything else is one of the module's own actions, shown by name.
 */
export function moduleUseText(action: string): { key: string, params: Record<string, string> } {
  const collection = /^collections\.([^.]+)\.(read|create|update|publish|delete)$/.exec(action)
  if (collection) return { key: `packages.packages.consent.uses.collection.${collection[2]}`, params: { collection: collection[1]! } }
  if (moduleGrantableCoreActions().includes(action)) return { key: `packages.packages.consent.uses.core.${action.replace('.', '_')}`, params: {} }
  return { key: 'packages.packages.consent.uses.own', params: { action } }
}

/** The largest server package SHADE accepts. */
export const MAX_PLUGIN_PACKAGE_BYTES = 10 * 1024 * 1024

/**
 * A path inside the package: relative, forward slashes, no `.` or `..` segments, plain characters only. So unpacking
 * can never write outside the module's own folder.
 */
export const PackagePath = z.string().min(1).max(300)
  .regex(/^[A-Za-z0-9_@-][A-Za-z0-9._@-]*(\/[A-Za-z0-9_@-][A-Za-z0-9._@-]*)*$/, 'Use a relative path inside the package')
  .refine(path => !path.split('/').some(part => part === '.' || part === '..'), 'Use a relative path inside the package')

/** A file's SHA-256, as 64 lowercase hex characters. */
const FileHash = z.string().regex(/^[0-9a-f]{64}$/, 'Use a SHA-256 hash as 64 lowercase hex characters')

/**
 * One file of the package, by content hash: where it goes in the module's folder, the SHA-256 of its bytes (hex), its
 * size in bytes, and whether it is binary (not UTF-8 text: an image, font or other asset). The bytes themselves are
 * stored in `module_package_files`, keyed by the hash, never inside the manifest: the signature covers the hashes, and
 * installing checks each file's bytes against its hash. A file may be zero bytes: esbuild's code splitting emits an
 * empty shared chunk when several admin pages side-effect-import a module that compiles to nothing (types only), and
 * the pages import that chunk by path, so it ships in the package like any other file.
 */
export const ModulePackageFileRef = z.object({
  path: PackagePath,
  hash: FileHash,
  size: z.number().int().nonnegative().max(MAX_PLUGIN_PACKAGE_BYTES),
  binary: z.boolean().optional()
})
export type ModulePackageFileRef = z.infer<typeof ModulePackageFileRef>

/** A file's bytes as stored in `module_package_files` and sent over the API. */
export interface ModuleFileContent {
  hash: string
  content: Buffer
}

export const ModulePackageFile = z.object({
  format: z.literal(3),
  name: z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, 'Use a version such as 1.0.0').max(40),
  /** The SHADE versions it works with, e.g. `^0.1.0`. */
  shade: z.string().min(1).max(100),
  description: z.string().max(300),
  /**
   * The modules it builds on, by name → the versions it works with (decision 0012), written by `shade-module build`
   * from the manifest's `requires` and covered by the signature: installing checks them against what is installed.
   */
  requires: z.record(z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40), z.string().min(1).max(100)).optional(),
  /**
   * Its own data migrations that must be done before this version runs, by short name → version (the manifest's
   * `contractAfter`, decision 0004 point 6.1), written by `shade-module build` and covered by the signature: installing
   * is refused until they are done, and the API leaves the package out at start while they are not.
   */
  contractAfter: z.record(z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40), z.number().int().min(1)).optional(),
  /**
   * What the module may do (decision 0011): its capabilities declaration resolved (`resolveCapabilities`), each
   * capability with its need, parameters and lines, written by `shade-module build` and covered by the signature. The
   * consent screen is generated from it, and the API leaves the package out when its manifest needs more.
   */
  capabilities: ResolvedCapabilitiesSchema,
  /**
   * The actions its own actor may perform (the manifest's `uses`, decision 0011 point 14), written by the build and
   * covered by the signature: worded on the consent, and the API leaves the package out when its manifest uses more.
   */
  uses: z.array(z.string().min(1).max(300)).max(500),
  /**
   * The packages bundled into its module.mjs, `name@version` (esbuild's inputs from node_modules), written by the
   * build: the approval flow compares them with the advisory list shipped with SHADE (decision 0011 point 6).
   */
  bundled: z.array(z.string().min(1).max(300)).max(5000).optional(),
  /**
   * Where it shows in the admin besides its pages (decision 0012: dashboard widgets, entry panels, settings sections),
   * written by `shade-module build` and covered by the signature: the consent screen lists it for information, and the
   * API refuses the package when its manifest shows in more places.
   */
  dashPlaces: ModuleDashPlaces,
  /** What changed in each version, newest first (`shared/changelog.ts`), from its CHANGELOG.md; covered by the signature. */
  changelog: ModuleChangelog.optional(),
  /** Files by content hash: path inside the module's folder → SHA-256 of its bytes. `module.mjs` must be among them. */
  files: z.array(ModulePackageFileRef).refine(files => files.some(file => file.path === 'module.mjs'), 'A package needs module.mjs')
    .refine(files => new Set(files.map(file => file.path)).size === files.length, 'Each path appears once'),
  signature: z.object({ key: z.string(), value: z.string() }).optional()
})
export type ModulePackageFile = z.infer<typeof ModulePackageFile>

/**
 * A package resolved for loading: its manifest and each file's bytes, keyed by path. The API builds this at start
 * from the manifest in `module_packages` and the bytes in `module_package_files`, verifies every hash, and unpacks it.
 */
export interface ResolvedModulePackage {
  pkg: ModulePackageFile
  /** Path inside the module's folder → the file's bytes. */
  files: Record<string, Buffer>
}

/** A server package as the Modules screen shows it. */
export interface InstalledModulePackage {
  name: string
  version: string
  description: string
  /** The trusted key it was signed with; null for an approved package. For an official package, the release key's id. */
  signedBy: string | null
  /** The signer it was installed under (decision 0019 point 6.1): "official", the operator key's name, or "approved". */
  signer: string
  /** For an approved package (decision 0011 point 6): who approved it (their name) and when; null for a signed one. */
  approval: { approvedBy: string | null, approvedAt: string, revoked: boolean } | null
  installedAt: string
  installedBy: string | null
  /** Whether this version runs in this process already; false until the API restarts (installs and updates). */
  active: boolean
  /** Why the API left this version out when it started, or null: it runs, or waits for a restart. */
  leftOut: { reason: ModulePackageLeftOutReason, detail: string } | null
  /** A version uploaded for a later SHADE (batch UP2): it switches in when SHADE starts on a version in `shade`. */
  staged: { version: string, shade: string } | null
  /** The version an update or a switch replaced, kept to switch back to (batch UP2), or null. */
  kept: KeptModulePackage | null
}

/**
 * The version of a module kept to switch to (batch UP2): earlier (`back`) or later (`forward`) than the installed one,
 * and why it can't be switched to now, or null when it can (decision 0004 point 6: it still checks out at start and the
 * installed version changed no tables and ran no data migrations it lacks).
 */
export interface KeptModulePackage {
  version: string
  direction: 'back' | 'forward'
  problem: string | null
}

/**
 * What switching to the kept version means, for its dialog (batch UP2): whether the capability states it had are restored
 * as they were (`restores`), or else the consent screen for it against the installed version (`summary`).
 */
export interface KeptPackageSwitch extends KeptModulePackage {
  name: string
  restores: boolean
  summary: ModulePackageSummary | null
}

/**
 * Why the API left a server package out at start (it runs without it):
 * - `invalid`: the stored file is not a package this SHADE reads.
 * - `signature`: not (or no longer) signed by a key this instance trusts, or changed after it was signed.
 * - `approval`: installed by an admin's approval (decision 0011 point 6) that no longer holds: approvals are switched
 *   off on this instance (`SHADE_PACKAGE_APPROVAL`), the approval was revoked, or the stored file is not the approved one.
 * - `revoked`: its signing key or its own hash is on a signed revocation list (decision 0019 points 6.4 and 6.5, batch
 *   RS6b), as a key taken out of the configuration is.
 * - `shade`: made for other SHADE versions than this one.
 * - `modules`: it imports modules this SHADE doesn't share.
 * - `capabilities`: its code needs more than its signed capabilities or uses, what the admin agreed to (decision
 *   0011), or shows in more places of the admin than its signed list.
 * - `requires`: a module it builds on is missing, of a version outside its range, or left out itself; modules
 *   require each other in a cycle; it is granted a collection another module does not share with it; or its manifest
 *   requires other modules than its signed list (decision 0012).
 * - `load`: its module.mjs threw when it was imported, or is not the module its package names.
 * - `contract`: a data migration it must find done (`contractAfter`) is not done yet, or its manifest names other
 *   marks than its signed list (decision 0004 point 6.1).
 */
export const PLUGIN_PACKAGE_LEFT_OUT_REASONS = ['invalid', 'signature', 'approval', 'revoked', 'shade', 'modules', 'capabilities', 'requires', 'load', 'contract'] as const
export type ModulePackageLeftOutReason = typeof PLUGIN_PACKAGE_LEFT_OUT_REASONS[number]

/** A package version the API left out at start, why, and the details in English (for the log, and shown as is). */
export interface ModulePackageLeftOut {
  version: string
  reason: ModulePackageLeftOutReason
  detail: string
}

/** A stored package's capabilities: its signed declaration (none when it doesn't parse). */
export function packageCapabilities(pkg: { capabilities?: unknown }): ResolvedCapabilities {
  const parsed = ResolvedCapabilitiesSchema.safeParse(pkg.capabilities)
  return parsed.success ? parsed.data as ResolvedCapabilities : {}
}

/** The actions a stored package's own actor may perform: its signed `uses`, sorted and once. */
export function packageUses(pkg: { uses?: unknown }): string[] {
  return Array.isArray(pkg.uses) ? [...new Set(pkg.uses.filter((use): use is string => typeof use === 'string'))].sort() : []
}

/** What the install screen shows of a server package before installing or approving it (`summaryOf`). */
export interface ModulePackageSummary {
  name: string
  version: string
  description: string
  /** The SHADE versions it works with. */
  shade: string
  /** Made for a later SHADE (batch UP2): stored now, it switches in when SHADE starts on a version in `shade`. */
  staged: boolean
  /** The trusted key it was signed with; null for a package an admin approves (decision 0011 point 6). For an official package, the release key's id. */
  signedBy: string | null
  /** Whether the signer is a release key of the image (decision 0019 point 6.1): the screens label it "Official". */
  official: boolean
  /** `installed`: an earlier version of the package; `development`: the module loaded from its own folder. */
  replaces: 'development' | 'installed' | null
  previousVersion: string | null
  /**
   * What it may do (decision 0011): its capabilities as signed in the package (`packageCapabilities`).
   */
  capabilities: ResolvedCapabilities
  /** The consent generated from them: each capability, what is new, what asks again, what is refused or skipped. */
  consent: CapabilityConsent
  /** The actions its own actor may perform (`uses`, decision 0011 point 14), as signed. */
  uses: string[]
  /** Those the installed version's actor could not; all of them for a new install. */
  newUses: string[]
  /** True when it asks for something the installed version did not, or nothing is installed: the consent is asked again. */
  asksForMore: boolean
  /**
   * Where it shows in the admin besides its pages (decision 0012), for information: no new data access, so nothing
   * is asked again for them.
   */
  dashPlaces: ModuleDashPlaces
  /** Those the installed version did not show in; all of them for a new install. */
  newDashPlaces: ModuleDashPlaces
  /** The modules it builds on (decision 0012): each with the versions it works with and the version installed. */
  requires: { name: string, range: string, installed: string }[]
  /**
   * The shared collections of those modules its own actor may act on (decision 0012), by module: the consent names
   * both modules. Each action is also among `uses`, where an update that adds one asks again.
   */
  sharedUses: { plugin: string, collection: string, actions: string[] }[]
  /** What changed since the installed version, newest first (`changelogBetween`); none for a new install or without a changelog. */
  changelog: ModuleChangelogEntry[]
}
