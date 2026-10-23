import * as z from 'zod'
import { CORE_ACTIONS } from '../../../kernel/actions'
import { isForbiddenToPlugins } from '../../../kernel/permissions'
import { normalizeAbilities, PluginAbilities } from '../../../kernel/plugins/abilities'
import { capabilitiesFromAbilities, type ResolvedCapabilities } from '../../../kernel/plugins/capabilities'
import { PluginAdminPlaces } from './admin-parts'
import { ResolvedCapabilitiesSchema } from './capabilities'

export { PLUGIN_ABILITY_KINDS, type PluginAbilityKind } from '../../../kernel/plugins/abilities'

/*
 * A server package (decision 0007): one file, `<name>-<version>.shade-plugin.json`, made by `shade-plugin build` and
 * installed as a trusted plugin when it is signed by a trusted key or an admin approved it (point 6). Format 2; format 1
 * is the sandbox package of decision 0007 (untrusted.ts). Its `files` mirror the plugin's folder, so installing is
 * unpacking them.
 */

/**
 * What a package takes from the instance instead of bundling it: the SDK, and the libraries whose values cross
 * between a plugin and core (schemas, tables, queries), which must be the instance's own copies (0007).
 * Packaging leaves these out; the API resolves a package's imports of them to its own; installing refuses a package
 * that imports any other module of these libraries.
 */
export const SHARED_MODULES = ['@shadestack/plugin-sdk/server', '@shadestack/plugin-sdk/shared', 'zod', 'drizzle-orm', 'drizzle-orm/pg-core'] as const

/** The core actions a plugin's own actor can be granted in `uses` (decision 0008): each has its own consent text. */
export const PLUGIN_GRANTABLE_CORE_ACTIONS: readonly string[] = CORE_ACTIONS.filter(action => !isForbiddenToPlugins(action))

/**
 * An action a plugin's actor is granted, as the install consent words it (decision 0008): the translation key under
 * `plugins.packages.consent.uses` and the values its text needs. A core action has its own text, a collection's action
 * names the collection (by slug: the screen shows its name when it knows it), its publish and delete saying what they
 * change, and anything else is one of the plugin's own actions, shown by name.
 */
export function pluginUseText(action: string): { key: string, params: Record<string, string> } {
  const collection = /^collections\.([^.]+)\.(read|create|update|publish|delete)$/.exec(action)
  if (collection) return { key: `plugins.packages.consent.uses.collection.${collection[2]}`, params: { collection: collection[1]! } }
  if (PLUGIN_GRANTABLE_CORE_ACTIONS.includes(action)) return { key: `plugins.packages.consent.uses.core.${action.replace('.', '_')}`, params: {} }
  return { key: 'plugins.packages.consent.uses.own', params: { action } }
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
   * The plugins it builds on, by name → the versions it works with (decision 0009), written by `shade-plugin build`
   * from the manifest's `requires` and covered by the signature: installing checks them against what is installed.
   */
  requires: z.record(z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40), z.string().min(1).max(100)).optional(),
  /**
   * What the plugin may do (decision 0008): its capabilities declaration resolved (`resolveCapabilities`), each
   * capability with its need, parameters and lines, written by `shade-plugin build` and covered by the signature. The
   * consent screen is generated from it, and the API leaves the package out when its manifest needs more.
   */
  capabilities: ResolvedCapabilitiesSchema.optional(),
  /**
   * The actions its own actor may perform (the manifest's `uses`, decision 0008 point 4), written by the build and
   * covered by the signature: worded on the consent, and the API leaves the package out when its manifest uses more.
   */
  uses: z.array(z.string().min(1).max(300)).max(500).optional(),
  /**
   * The packages bundled into its plugin.mjs, `name@version` (esbuild's inputs from node_modules), written by the
   * build: the approval flow compares them with the advisory list shipped with SHADE (decision 0007 point 6).
   */
  bundled: z.array(z.string().min(1).max(300)).max(5000).optional(),
  /**
   * Packages built before the declaration: what the plugin could do beyond the admin, by kind (decision 0008), signed
   * the same way. Read as capabilities (`packageCapabilities`, `capabilitiesFromAbilities`); a package with neither
   * may do none of it.
   */
  abilities: PluginAbilities.optional(),
  /**
   * Where it shows in the admin besides its pages (decision 0009: dashboard widgets, entry panels, settings sections),
   * written by `shade-plugin build` and covered by the signature: the consent screen lists it for information, and the
   * API refuses the package when its manifest shows in more places. A package without it (built before) shows in none.
   */
  adminPlaces: PluginAdminPlaces.optional(),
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
  /** For an approved package (decision 0007 point 6): who approved it (their name) and when; null for a signed one. */
  approval: { approvedBy: string | null, approvedAt: string, revoked: boolean } | null
  installedAt: string
  installedBy: string | null
  /** Whether this version runs in this process already; false until the API restarts (installs and updates). */
  active: boolean
  /** Why the API left this version out when it started, or null: it runs, or waits for a restart. */
  leftOut: { reason: PluginPackageLeftOutReason, detail: string } | null
}

/**
 * Why the API left a server package out at start (it runs without it):
 * - `invalid`: the stored file is not a package this SHADE reads.
 * - `signature`: not (or no longer) signed by a key this instance trusts, or changed after it was signed.
 * - `approval`: installed by an admin's approval (decision 0007 point 6) that no longer holds: approvals are switched
 *   off on this instance (`SHADE_PLUGIN_APPROVAL`), the approval was revoked, or the stored file is not the approved one.
 * - `shade`: made for other SHADE versions than this one.
 * - `modules`: it imports modules this SHADE doesn't share.
 * - `capabilities`: its code needs more than its signed capabilities or uses, what the admin agreed to (decision
 *   0008), or shows in more places of the admin than its signed list.
 * - `abilities`: the same for a package built before the declaration, compared with its signed list of abilities.
 * - `requires`: a plugin it builds on is missing, of a version outside its range, or left out itself; plugins
 *   require each other in a cycle; it is granted a collection another plugin does not share with it; or its manifest
 *   requires other plugins than its signed list (decision 0009).
 */
export const PLUGIN_PACKAGE_LEFT_OUT_REASONS = ['invalid', 'signature', 'approval', 'shade', 'modules', 'capabilities', 'abilities', 'requires'] as const
export type PluginPackageLeftOutReason = typeof PLUGIN_PACKAGE_LEFT_OUT_REASONS[number]

/** A package version the API left out at start, why, and the details in English (for the log, and shown as is). */
export interface PluginPackageLeftOut {
  version: string
  reason: PluginPackageLeftOutReason
  detail: string
}

/** True for a package built before the capabilities declaration: it carries signed `abilities`, or nothing. */
export const isLegacyPackage = (pkg: { capabilities?: unknown }): boolean => pkg.capabilities === undefined

/** What a package built before lists it can do, by kind; nothing when it lists nothing (or nothing readable). */
export function abilitiesOfPackage(pkg: { abilities?: unknown }): PluginAbilities {
  const parsed = PluginAbilities.safeParse(pkg.abilities ?? {})
  return parsed.success ? normalizeAbilities(parsed.data) : {}
}

/**
 * A package's capabilities: its signed declaration, or for a package built before, its signed `abilities` read as
 * capabilities (`capabilitiesFromAbilities`), so packages already stored keep loading and show the same consent.
 */
export function packageCapabilities(pkg: { capabilities?: unknown, abilities?: unknown }): ResolvedCapabilities {
  if (isLegacyPackage(pkg)) return capabilitiesFromAbilities(abilitiesOfPackage(pkg))
  const parsed = ResolvedCapabilitiesSchema.safeParse(pkg.capabilities)
  return parsed.success ? parsed.data as ResolvedCapabilities : {}
}

/** The actions a package's own actor may perform: its signed `uses`, or a package built before's `abilities.uses`. */
export function packageUses(pkg: { capabilities?: unknown, uses?: unknown, abilities?: unknown }): string[] {
  const listed = isLegacyPackage(pkg) ? abilitiesOfPackage(pkg).uses : pkg.uses
  return Array.isArray(listed) ? [...new Set(listed.filter((use): use is string => typeof use === 'string'))].sort() : []
}
