import * as z from 'zod'
import { abilitiesOfCapabilities, derivedCapabilities, LEGACY_ABILITY_KINDS } from './capabilities'
import type { ShadePlugin } from './define'

/*
 * The signed `abilities` of server packages built before the capabilities declaration (decision 0008, *Consequences*):
 * what a plugin could do beyond the admin, by kind. The declaration (`capabilities.ts`) replaced them; this file stays
 * only to read and compare the packages built before. `capabilitiesFromAbilities` reads such a list as capabilities,
 * and `pluginAbilities` says what a manifest does in the old kinds (its derived capabilities read backwards, with its
 * `uses`), so a package built before is compared in the terms its admin agreed to and keeps loading while its manifest
 * does nothing its list leaves out. Browser-safe: the package schema (plugin-manager/shared/packages.ts) uses it.
 */

/** The kinds of abilities, in the order the consent screen shows them. */
export const PLUGIN_ABILITY_KINDS = LEGACY_ABILITY_KINDS
export type PluginAbilityKind = (typeof PLUGIN_ABILITY_KINDS)[number]

const Names = z.array(z.string().min(1).max(300)).max(500)

/**
 * A plugin's abilities by kind, each a list of names:
 * - `visitorRoutes`: its routes for signed-in visitors, as `<METHOD> <path>` (the plugin sees who they are), with the
 *   ability a route needs after it (`GET /bookings (bookings.read)`, decision 0011);
 * - `visitorGroups`: its visitor groups (decision 0011), one line per group, scope, ability (those of included groups
 *   too) and group it assigns (`userRoleLines`), so widening any of them is a new line;
 * - `visitorTables`: its tables referring to user accounts (`userReference`, `userReference` when it was signed);
 * - `personalData`: its personal data sources, by key;
 * - `formSubmissions`: `onSubmission` when it can receive the submissions of forms an admin connects to it
 *   (`forms.onSubmission`, decision 0010);
 * - `publicRoutes`: its routes anyone can call, as `<METHOD> <path>`;
 * - `readRoutes`: what it adds to the read API that sites build from (decision 0013), as `GET /api/v1/content/<name><path>`
 *   and `site <key>` for a part of the site data;
 * - `rebuilds`: `rebuild` when it takes part in every rebuild of the frontends (the manifest's `rebuild`);
 * - `outsideSources`: outside addresses its site parts or admin screens load from (the manifest's `allowedSources`), as
 *   `<site|admin> <kind> <source>`;
 * - `jobs`: its schedules (the manifest's `schedules`), by name. Both kinds keep their names here, since they are
 *   signed into packages, until the capabilities declaration replaces this list (decision 0008);
 * - `uses`: the actions its own actor may perform in its schedules and its public and visitor routes (decision 0008), such
 *   as `collections.posts.read`; with a required plugin's shared collections among them (decision 0009);
 * - `sharedCollections`: its collections that plugins requiring it may be granted (`shares.collections`, decision
 *   0009), by slug;
 * - `sharedVisitorGroups`: its visitor groups whose abilities plugins requiring it may check (`shares.visitorGroups`,
 *   decision 0011), by name.
 * Strict: a kind this SHADE doesn't know is refused, never ignored, so nothing goes unshown.
 */
export const PluginAbilities = z.strictObject({
  visitorRoutes: Names.optional(),
  visitorTables: Names.optional(),
  personalData: Names.optional(),
  formSubmissions: Names.optional(),
  publicRoutes: Names.optional(),
  readRoutes: Names.optional(),
  rebuilds: Names.optional(),
  outsideSources: Names.optional(),
  jobs: Names.optional(),
  uses: Names.optional(),
  sharedCollections: Names.optional(),
  visitorGroups: Names.optional(),
  sharedVisitorGroups: Names.optional()
})
export type PluginAbilities = z.infer<typeof PluginAbilities>

/** The same abilities, each list sorted and without repeats, and empty lists left out: what is signed and compared. */
export function normalizeAbilities(abilities: Readonly<Partial<Record<PluginAbilityKind, readonly string[]>>>): PluginAbilities {
  const normal: PluginAbilities = {}
  for (const kind of PLUGIN_ABILITY_KINDS) {
    const names = [...new Set(abilities[kind] ?? [])].sort()
    if (names.length) normal[kind] = names
  }
  return normal
}

/**
 * What a plugin's manifest does, in the old kinds: its derived capabilities (`derivedCapabilities`) read back into the
 * kinds they replaced (`abilitiesOfCapabilities`), and the actions its own actor may perform (`uses`). What the old
 * list never said (session and token routes, admin places, payments) is left out, as it was.
 */
export function pluginAbilities(plugin: ShadePlugin): PluginAbilities {
  return normalizeAbilities({ ...abilitiesOfCapabilities(derivedCapabilities(plugin)), uses: [...(plugin.uses ?? [])] })
}

/** What `abilities` has that `listed` doesn't (nothing when `listed` covers it). No list is an empty one. */
export function abilitiesBeyond(abilities: PluginAbilities, listed: PluginAbilities | null | undefined): PluginAbilities {
  const beyond: Partial<Record<PluginAbilityKind, string[]>> = {}
  for (const kind of PLUGIN_ABILITY_KINDS) {
    const known = new Set(listed?.[kind] ?? [])
    beyond[kind] = (abilities[kind] ?? []).filter(name => !known.has(name))
  }
  return normalizeAbilities(beyond)
}

/** True when there is any ability in the list. */
export const hasAbilities = (abilities: PluginAbilities): boolean => PLUGIN_ABILITY_KINDS.some(kind => (abilities[kind]?.length ?? 0) > 0)

/** The abilities in one line, for errors and logs: `visitorRoutes GET /notes, POST /notes; jobs sync`. */
export const describeAbilities = (abilities: PluginAbilities): string =>
  PLUGIN_ABILITY_KINDS.filter(kind => abilities[kind]?.length).map(kind => `${kind} ${abilities[kind]!.join(', ')}`).join('; ')
