import * as z from 'zod'
import { CORE_ACTIONS } from '../../../platform/actions'
import { isForbiddenToPlugins } from '../../../platform/permissions'
import { PluginAbilities } from '../../../platform/plugins/abilities'
import { PluginAdminPlaces } from './admin-parts'

export { PLUGIN_ABILITY_KINDS, type PluginAbilityKind } from '../../../platform/plugins/abilities'

/*
 * A plugin package (decision 0044): one file, `<name>-<version>.shade-plugin.json`, made by `shade-plugin build` and
 * installed with full access when it is signed by a trusted key. Format 2; format 1 is the sandboxed plugin file of
 * decision 0040 (uploads.ts). Its `files` mirror the plugin's folder, so installing is unpacking them.
 */

/**
 * What a package takes from the instance instead of bundling it: the SDK, and the libraries whose values cross
 * between a plugin and core (schemas, tables, queries), which must be the instance's own copies (0044, point 5).
 * Packaging leaves these out; the API resolves a package's imports of them to its own; installing refuses a package
 * that imports any other module of these libraries.
 */
export const SHARED_MODULES = ['@shadestack/plugin-sdk/server', '@shadestack/plugin-sdk/shared', 'zod', 'drizzle-orm', 'drizzle-orm/pg-core'] as const

/** The core actions a plugin's own actor can be granted in `uses` (decision 0055): each has its own consent text. */
export const PLUGIN_GRANTABLE_CORE_ACTIONS: readonly string[] = CORE_ACTIONS.filter(action => !isForbiddenToPlugins(action))

/**
 * Actions of a collection whose consent says more than the collection's verb: publishing and deleting the site's
 * pages change what visitors see (decision 0055). Their texts are under `plugins.packages.consent.uses.pages`.
 */
const PAGE_USES: Readonly<Record<string, string>> = { 'collections.pages.publish': 'publish', 'collections.pages.delete': 'delete' }

/**
 * An action a plugin's actor is granted, as the install consent words it (decision 0055): the translation key under
 * `plugins.packages.consent.uses` and the values its text needs. A core action has its own text, so do publishing and
 * deleting the site's pages, any other collection's action names the collection (by slug: the screen shows its name
 * when it knows it), and anything else is one of the plugin's own actions, shown by name.
 */
export function pluginUseText(action: string): { key: string, params: Record<string, string> } {
  if (PAGE_USES[action]) return { key: `plugins.packages.consent.uses.pages.${PAGE_USES[action]}`, params: {} }
  const collection = /^collections\.([^.]+)\.(read|create|update|publish|delete)$/.exec(action)
  if (collection) return { key: `plugins.packages.consent.uses.collection.${collection[2]}`, params: { collection: collection[1]! } }
  if (PLUGIN_GRANTABLE_CORE_ACTIONS.includes(action)) return { key: `plugins.packages.consent.uses.core.${action.replace('.', '_')}`, params: {} }
  return { key: 'plugins.packages.consent.uses.own', params: { action } }
}

/** The largest package SHADE accepts. */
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
   * The plugins it builds on, by name → the versions it works with (decision 0057), written by `shade-plugin build`
   * from the manifest's `requires` and covered by the signature: installing checks them against what is installed.
   */
  requires: z.record(z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40), z.string().min(1).max(100)).optional(),
  /**
   * What the plugin can do beyond the admin (decision 0053), written by `shade-plugin build` from the manifest and
   * covered by the signature: the consent screen lists it, and the API refuses the package when its manifest can do
   * more. A package without it (built before) may do none of it.
   */
  abilities: PluginAbilities.optional(),
  /**
   * Where it shows in the admin besides its pages (decision 0056: dashboard widgets, entry panels, settings sections),
   * written by `shade-plugin build` and covered by the signature: the consent screen lists it for information, and the
   * API refuses the package when its manifest shows in more places. A package without it (built before) shows in none.
   */
  adminPlaces: PluginAdminPlaces.optional(),
  /** Path inside the plugin's folder → contents (UTF-8 text). `plugin.mjs` is the manifest and server code. */
  files: z.record(PackagePath, z.string()).refine(files => 'plugin.mjs' in files, 'A package needs plugin.mjs'),
  signature: z.object({ key: z.string(), value: z.string() }).optional()
})
export type PluginPackageFile = z.infer<typeof PluginPackageFile>

/** An installed package as the Plugins screen shows it. */
export interface InstalledPluginPackage {
  name: string
  version: string
  description: string
  /** The trusted key it was signed with. */
  signedBy: string
  installedAt: string
  installedBy: string | null
  /** Whether this version runs in this process already; false until the API restarts (installs and updates). */
  active: boolean
  /** Why the API left this version out when it started, or null: it runs, or waits for a restart. */
  leftOut: { reason: PluginPackageLeftOutReason, detail: string } | null
}

/**
 * Why the API left an installed package out at start (it runs without it):
 * - `invalid`: the stored file is not a package this SHADE reads.
 * - `signature`: not (or no longer) signed by a key this instance trusts, or changed after it was signed.
 * - `shade`: made for other SHADE versions than this one.
 * - `modules`: it imports modules this SHADE doesn't share.
 * - `abilities`: its code can do more than its signed list of abilities, what the admin agreed to (decision 0053).
 * - `requires`: a plugin it builds on is missing, of a version outside its range, or left out itself; plugins
 *   require each other in a cycle; it is granted a collection another plugin does not share with it; or its manifest
 *   requires other plugins than its signed list (decision 0057).
 */
export const PLUGIN_PACKAGE_LEFT_OUT_REASONS = ['invalid', 'signature', 'shade', 'modules', 'abilities', 'requires'] as const
export type PluginPackageLeftOutReason = typeof PLUGIN_PACKAGE_LEFT_OUT_REASONS[number]

/** A package version the API left out at start, why, and the details in English (for the log, and shown as is). */
export interface PluginPackageLeftOut {
  version: string
  reason: PluginPackageLeftOutReason
  detail: string
}
