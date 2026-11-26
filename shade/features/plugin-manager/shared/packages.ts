import * as z from 'zod'
import { PluginChangelog, type PluginChangelogEntry } from './changelog.ts'
import { CORE_ACTIONS } from '../../../kernel/actions.ts'
import { mayHold } from '../../../kernel/permissions.ts'
import type { ResolvedCapabilities } from '../../../kernel/plugins/capabilities/index.ts'
import { PluginAdminPlaces } from './admin-parts.ts'
import { ResolvedCapabilitiesSchema, type CapabilityConsent } from './capabilities.ts'

/*
 * A server package (decision 0011): one file, `<name>-<version>.shade-plugin.json`, made by `shade-plugin build` and
 * installed as a trusted plugin when it is signed by a trusted key or an admin approved it (point 6). Format 2; format 1
 * is the sandbox package of decision 0011 (untrusted.ts). Its `files` mirror the plugin's folder, so installing is
 * unpacking them.
 */

/**
 * What a package takes from the instance instead of bundling it: the SDK, and the libraries whose values cross
 * between a plugin and core (schemas, tables, queries), which must be the instance's own copies (0011).
 * Packaging leaves these out; the API resolves a package's imports of them to its own; installing refuses a package
 * that imports any other module of these libraries.
 */
export const SHARED_MODULES = ['@shadestack/plugin-sdk/server', '@shadestack/plugin-sdk/shared', 'zod', 'drizzle-orm', 'drizzle-orm/pg-core'] as const

/** The core actions a plugin's own actor can be granted in `uses` (decision 0011): each has its own consent text. */
export const PLUGIN_GRANTABLE_CORE_ACTIONS: readonly string[] = CORE_ACTIONS.filter(action => mayHold('plugin', action))

/**
 * An action a plugin's actor is granted, as the install consent words it (decision 0011): the translation key under
 * `pluginManager.packages.consent.uses` and the values its text needs. A core action has its own text, a collection's action
 * names the collection (by slug: the screen shows its name when it knows it), its publish and delete saying what they
 * change, and anything else is one of the plugin's own actions, shown by name.
 */
export function pluginUseText(action: string): { key: string, params: Record<string, string> } {
  const collection = /^collections\.([^.]+)\.(read|create|update|publish|delete)$/.exec(action)
  if (collection) return { key: `pluginManager.packages.consent.uses.collection.${collection[2]}`, params: { collection: collection[1]! } }
  if (PLUGIN_GRANTABLE_CORE_ACTIONS.includes(action)) return { key: `pluginManager.packages.consent.uses.core.${action.replace('.', '_')}`, params: {} }
  return { key: 'pluginManager.packages.consent.uses.own', params: { action } }
}

/** The largest server package SHADE accepts. */
export const MAX_PLUGIN_PACKAGE_BYTES = 10 * 1024 * 1024

/**
 * A path inside the package: relative, forward slashes, no `.` or `..` segments, plain characters only. So unpacking
 * can never write outside the plugin's own folder.
 */
const PackagePath = z.string().min(1).max(300)
  .regex(/^[A-Za-z0-9_@-][A-Za-z0-9._@-]*(\/[A-Za-z0-9_@-][A-Za-z0-9._@-]*)*$/, 'Use a relative path inside the package')
  .refine(path => !path.split('/').some(part => part === '.' || part === '..'), 'Use a relative path inside the package')

export const PluginPackageFile = z.object({
  format: z.literal(2),
  name: z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, 'Use a version such as 1.0.0').max(40),
  /** The SHADE versions it works with, e.g. `^0.1.0`. */
  shade: z.string().min(1).max(100),
  description: z.string().max(300),
  /**
   * The plugins it builds on, by name → the versions it works with (decision 0012), written by `shade-plugin build`
   * from the manifest's `requires` and covered by the signature: installing checks them against what is installed.
   */
  requires: z.record(z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40), z.string().min(1).max(100)).optional(),
  /**
   * Its own data migrations that must be done before this version runs, by short name → version (the manifest's
   * `contractAfter`, decision 0004 point 6.1), written by `shade-plugin build` and covered by the signature: installing
   * is refused until they are done, and the API leaves the package out at start while they are not.
   */
  contractAfter: z.record(z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40), z.number().int().min(1)).optional(),
  /**
   * What the plugin may do (decision 0011): its capabilities declaration resolved (`resolveCapabilities`), each
   * capability with its need, parameters and lines, written by `shade-plugin build` and covered by the signature. The
   * consent screen is generated from it, and the API leaves the package out when its manifest needs more.
   */
  capabilities: ResolvedCapabilitiesSchema,
  /**
   * The actions its own actor may perform (the manifest's `uses`, decision 0011 point 14), written by the build and
   * covered by the signature: worded on the consent, and the API leaves the package out when its manifest uses more.
   */
  uses: z.array(z.string().min(1).max(300)).max(500),
  /**
   * The packages bundled into its plugin.mjs, `name@version` (esbuild's inputs from node_modules), written by the
   * build: the approval flow compares them with the advisory list shipped with SHADE (decision 0011 point 6).
   */
  bundled: z.array(z.string().min(1).max(300)).max(5000).optional(),
  /**
   * Where it shows in the admin besides its pages (decision 0012: dashboard widgets, entry panels, settings sections),
   * written by `shade-plugin build` and covered by the signature: the consent screen lists it for information, and the
   * API refuses the package when its manifest shows in more places.
   */
  adminPlaces: PluginAdminPlaces,
  /** What changed in each version, newest first (`shared/changelog.ts`), from its CHANGELOG.md; covered by the signature. */
  changelog: PluginChangelog.optional(),
  /** Path inside the plugin's folder → contents (UTF-8 text). `plugin.mjs` is the manifest and server code. */
  files: z.record(PackagePath, z.string()).refine(files => 'plugin.mjs' in files, 'A package needs plugin.mjs'),
  signature: z.object({ key: z.string(), value: z.string() }).optional()
})
export type PluginPackageFile = z.infer<typeof PluginPackageFile>

/** A server package as the Plugins screen shows it. */
export interface InstalledPluginPackage {
  name: string
  version: string
  description: string
  /** The trusted key it was signed with; null for an approved package. */
  signedBy: string | null
  /** For an approved package (decision 0011 point 6): who approved it (their name) and when; null for a signed one. */
  approval: { approvedBy: string | null, approvedAt: string, revoked: boolean } | null
  installedAt: string
  installedBy: string | null
  /** Whether this version runs in this process already; false until the API restarts (installs and updates). */
  active: boolean
  /** Why the API left this version out when it started, or null: it runs, or waits for a restart. */
  leftOut: { reason: PluginPackageLeftOutReason, detail: string } | null
  /** A version uploaded for a later SHADE (batch UP2): it switches in when SHADE starts on a version in `shade`. */
  staged: { version: string, shade: string } | null
  /** The version an update or a switch replaced, kept to switch back to (batch UP2), or null. */
  kept: KeptPluginPackage | null
}

/**
 * The version of a plugin kept to switch to (batch UP2): earlier (`back`) or later (`forward`) than the installed one,
 * and why it can't be switched to now, or null when it can (decision 0004 point 6: it still checks out at start and the
 * installed version changed no tables and ran no data migrations it lacks).
 */
export interface KeptPluginPackage {
  version: string
  direction: 'back' | 'forward'
  problem: string | null
}

/**
 * What switching to the kept version means, for its dialog (batch UP2): whether the capability states it had are restored
 * as they were (`restores`), or else the consent screen for it against the installed version (`summary`).
 */
export interface KeptPackageSwitch extends KeptPluginPackage {
  name: string
  restores: boolean
  summary: PluginPackageSummary | null
}

/**
 * Why the API left a server package out at start (it runs without it):
 * - `invalid`: the stored file is not a package this SHADE reads.
 * - `signature`: not (or no longer) signed by a key this instance trusts, or changed after it was signed.
 * - `approval`: installed by an admin's approval (decision 0011 point 6) that no longer holds: approvals are switched
 *   off on this instance (`SHADE_PLUGIN_APPROVAL`), the approval was revoked, or the stored file is not the approved one.
 * - `shade`: made for other SHADE versions than this one.
 * - `modules`: it imports modules this SHADE doesn't share.
 * - `capabilities`: its code needs more than its signed capabilities or uses, what the admin agreed to (decision
 *   0011), or shows in more places of the admin than its signed list.
 * - `requires`: a plugin it builds on is missing, of a version outside its range, or left out itself; plugins
 *   require each other in a cycle; it is granted a collection another plugin does not share with it; or its manifest
 *   requires other plugins than its signed list (decision 0012).
 * - `load`: its plugin.mjs threw when it was imported, or is not the plugin its package names.
 * - `contract`: a data migration it must find done (`contractAfter`) is not done yet, or its manifest names other
 *   marks than its signed list (decision 0004 point 6.1).
 */
export const PLUGIN_PACKAGE_LEFT_OUT_REASONS = ['invalid', 'signature', 'approval', 'shade', 'modules', 'capabilities', 'requires', 'load', 'contract'] as const
export type PluginPackageLeftOutReason = typeof PLUGIN_PACKAGE_LEFT_OUT_REASONS[number]

/** A package version the API left out at start, why, and the details in English (for the log, and shown as is). */
export interface PluginPackageLeftOut {
  version: string
  reason: PluginPackageLeftOutReason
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
export interface PluginPackageSummary {
  name: string
  version: string
  description: string
  /** The SHADE versions it works with. */
  shade: string
  /** Made for a later SHADE (batch UP2): stored now, it switches in when SHADE starts on a version in `shade`. */
  staged: boolean
  /** The trusted key it was signed with; null for a package an admin approves (decision 0011 point 6). */
  signedBy: string | null
  /** `installed`: an earlier version of the package; `development`: the plugin loaded from its own folder. */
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
  adminPlaces: PluginAdminPlaces
  /** Those the installed version did not show in; all of them for a new install. */
  newAdminPlaces: PluginAdminPlaces
  /** The plugins it builds on (decision 0012): each with the versions it works with and the version installed. */
  requires: { name: string, range: string, installed: string }[]
  /**
   * The shared collections of those plugins its own actor may act on (decision 0012), by plugin: the consent names
   * both plugins. Each action is also among `uses`, where an update that adds one asks again.
   */
  sharedUses: { plugin: string, collection: string, actions: string[] }[]
  /** What changed since the installed version, newest first (`changelogBetween`); none for a new install or without a changelog. */
  changelog: PluginChangelogEntry[]
}
